'use strict';
/* niente innerHTML con dati che cambiano: tutto il testo passa da textContent */

const GIORNI = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'];
const TIPI = ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO'];
const stato = { csrf: null, io: null, operatori: [], imp: null };

function h(tag, attrs, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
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
function mostra(...n) { app().replaceChildren(...n); }

let timerMsg;
function messaggio(testo, errore = false, durata = 0) {
  const m = $('#messaggio');
  m.textContent = testo; m.className = errore ? 'errore' : ''; m.hidden = false;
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

// avviso che non blocca niente: sta in alto a destra finché non lo chiudi o premi un pulsante.
// Si usa per i suggerimenti ("Decidi ora"), dove una finestra che copre la pagina intercetterebbe i clic
function avvisoFlottante({ titolo, testo, bottoni = [] }) {
  document.querySelector('.avviso-flottante')?.remove();
  const el = h('div', { class: 'avviso-flottante no-stampa', role: 'status' },
    h('button', { class: 'chiudi-avviso', 'aria-label': 'Chiudi l\'avviso', onclick: () => el.remove() }, '×'),
    h('strong', null, titolo), testo ? h('p', null, testo) : null,
    h('div', { class: 'riga' }, bottoni.map((b) => h('button', { class: b.primario ? 'primario' : '', onclick: () => { el.remove(); b.azione?.(); } }, b.testo))));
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
    const inp = h('input', { required: true, autocomplete: 'off' });
    const d = h('dialog', null, h('form', { method: 'dialog', onsubmit: (ev) => { ev.preventDefault(); risolvi(inp.value.trim() || null); d.close(); } },
      h('p', null, testo), inp,
      h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'OK'), h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
    d.addEventListener('close', () => { risolvi(null); d.remove(); });
    mostraModale(d); inp.focus();
  });
}
function conferma(testo) {
  return new Promise((risolvi) => {
    const d = h('dialog', null, h('p', null, testo),
      h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => { risolvi(true); d.close(); } }, 'Continua'), h('button', { onclick: () => d.close() }, 'Annulla')));
    d.addEventListener('close', () => { risolvi(false); d.remove(); });
    mostraModale(d);
  });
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
      h('td', null, h('button', { onclick: () => prova(messaggioCredenziali(r), 'Messaggio') }, 'Copia')))))),
    h('label', null, 'Messaggio pronto da incollare'), area,
    h('div', { class: 'riga' },
      h('button', { class: 'primario', onclick: () => prova(tutto, righe.length > 1 ? 'Tutto il testo' : 'Messaggio') }, righe.length > 1 ? 'Copia tutti i messaggi' : 'Copia messaggio'),
      h('button', { onclick: () => prova(righe.map((r) => r[2]).join('\n'), righe.length > 1 ? 'Codici' : 'Codice') }, righe.length > 1 ? 'Copia solo i codici' : 'Copia solo il codice'),
      h('button', { onclick: () => d.close() }, 'Chiudi')));
}

// struttura: menu, schede, ricerca, tabelle, pannello laterale
function chrome(acceso, operatore = false) {
  document.body.classList.toggle('autenticato', acceso);
  document.body.classList.toggle('operatore', operatore);
  if (!acceso) chiudiCassetto();
}
function apriCassetto(titolo, ...contenuto) {
  const c = $('#cassetto');
  c.replaceChildren(h('div', { class: 'testa' }, titolo, h('button', { onclick: chiudiCassetto, 'aria-label': 'Chiudi pannello' }, '×')), ...contenuto);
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
// intestazioni: testo oppure { t, num, nosort }
function tabella(intestazioni, righe, vuoto = 'Nessun dato da mostrare.') {
  if (!righe.length) righe = [h('tr', { class: 'riga-vuota' }, h('td', { colspan: intestazioni.length }, vuoto))];
  const tab = h('table', { class: 'dati' },
    h('thead', null, h('tr', null, intestazioni.map((i) => (typeof i === 'string'
      ? h('th', null, i)
      : h('th', { class: [i.num ? 'num' : '', i.cls || ''].filter(Boolean).join(' '), 'data-nosort': i.nosort ? '' : null, title: i.title ?? null }, i.t))))),
    h('tbody', null, righe));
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
    return h('div', { class: 'allerta ok' }, ri.decise
      ? `Tutto a posto: gli incarichi lasciati dalle assenze delle prossime 4 settimane sono già tutti decisi (${ri.decise} ${ri.decise === 1 ? 'decisione' : 'decisioni'}).`
      : ri.giorniAssenza ? 'Nelle prossime 4 settimane ci sono assenze, ma nessuna lascia incarichi da coprire.'
        : 'Nessuna assenza approvata nelle prossime 4 settimane: niente da coprire.');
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
      h('button', { onclick: () => { stato.dataProposte = x.data; apri('proposte'); } }, 'Decidi →'))),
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
const virgola = (testo) => String(testo).replace(/(d).(d)/g, '$1,$2');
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

// accesso
function schermataAccesso() {
  chrome(false);
  const login = h('input', { id: 'login', autocomplete: 'username', required: true });
  const pw = h('input', { id: 'pw', type: 'password', autocomplete: 'current-password', required: true });
  mostra(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    const r = await prova(() => api('POST', '/api/accesso', { login: login.value, password: pw.value }));
    if (r) { stato.csrf = r.csrf; avvia(); }
  } },
  h('h2', null, 'Accesso'),
  h('label', { for: 'login' }, 'Codice utente'), login,
  h('label', { for: 'pw' }, 'Password'), pw,
  h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Entra'),
    // senza le parentesi la funzione riceverebbe l'evento del clic al posto del codice
    h('button', { type: 'button', onclick: () => schermataRegistrazione() }, 'Ho un codice di invito'))));
}

const DA_LINK = new URLSearchParams(location.search).get('invito');
if (DA_LINK) history.replaceState(null, '', location.pathname); // il codice d'invito non deve restare nella barra degli indirizzi
// dal testo incollato (anche un messaggio o un link intero) prendo il codice a 4 gruppi di 4 caratteri
const estraiInvito = (t) => {
  const testo = typeof t === 'string' ? t : '';
  return (/[A-Za-z0-9]{4}(?:-[A-Za-z0-9]{4}){3}/.exec(testo) || [testo.trim()])[0].toUpperCase();
};
function schermataRegistrazione(precompilato = '') {
  chrome(false);
  const inv = h('input', { autocomplete: 'off', required: true, placeholder: 'XXXX-XXXX-XXXX-XXXX', value: typeof precompilato === 'string' && precompilato ? estraiInvito(precompilato) : '' });
  inv.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); inv.value = estraiInvito(t); } });
  const incolla = async () => { try { inv.value = estraiInvito(await navigator.clipboard.readText()); } catch { messaggio('Incolla manualmente con Ctrl+V', true); inv.focus(); } };
  const pw = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 12 });
  mostra(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    const r = await prova(() => api('POST', '/api/registrazione', { invito: inv.value, password: pw.value }));
    if (r) { messaggio('Registrazione completata: ora puoi accedere'); schermataAccesso(); }
  } },
  h('h2', null, 'Registrazione o nuova password'),
  h('label', null, 'Codice di invito (monouso)'), h('div', { class: 'riga' }, inv, h('button', { type: 'button', onclick: incolla }, 'Incolla')),
  typeof precompilato === 'string' && precompilato ? h('div', { class: 'aiuto' }, 'Codice inserito automaticamente dal link.') : null,
  h('label', null, 'Scegli una password (almeno 12 caratteri, con maiuscole, minuscole e numeri)'), pw,
  h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Registrati'), h('button', { type: 'button', onclick: schermataAccesso }, 'Indietro'))));
}

async function schermataMfa() {
  const io = stato.io;
  let info = null;
  const codice = h('input', { inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', required: true });
  const blocco = h('div');
  if (!io.mfa_attiva) {
    info = await prova(() => api('POST', '/api/mfa/inizia'));
    if (info) blocco.append(
      h('p', null, 'Per sicurezza, oltre alla password serve un codice che cambia ogni volta. Va impostato una volta sola:'),
      h('ol', null,
        h('li', null, 'Sul telefono scarica un\'app che crea i codici (per esempio «Google Authenticator» o «Microsoft Authenticator»).'),
        h('li', null, 'Nell\'app scegli «Aggiungi» e poi «Inserisci una chiave».'),
        h('li', null, 'Scrivi questa chiave: ', h('code', null, info.segreto)),
        h('li', null, 'L\'app ti mostra un codice di 6 cifre: scrivilo qui sotto.')),
      h('details', null, h('summary', null, 'Per chi sa usarlo: indirizzo completo per l\'app'), h('p', { class: 'mono' }, info.uri)));
  } else blocco.append(h('p', null, 'Apri l\'app dei codici sul telefono e scrivi qui il codice di 6 cifre che mostra adesso.'));
  mostra(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    const r = await prova(() => api('POST', '/api/mfa/conferma', { codice: codice.value }));
    if (r) avvia();
  } }, h('h2', null, 'Verifica a due passaggi'), blocco,
  io.modalita_prova ? h('p', { class: 'aiuto' }, 'Modalità di prova: qui il codice 000000 vale come verifica a due passaggi. Online non esiste.') : null,
  h('label', null, 'Codice a 6 cifre'), codice, h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Conferma'))));
}

async function avvia() {
  const io = await api('GET', '/api/io').catch(() => null);
  if (!io) return DA_LINK ? schermataRegistrazione(DA_LINK) : schermataAccesso();
  stato.io = io; stato.csrf = io.csrf;
  $('#modo-prova').hidden = !io.modalita_prova;
  $('#utente').textContent = io.login;
  if (io.ruolo === 'admin' && !io.mfa_ok) { chrome(false); return schermataMfa(); }
  chrome(true, io.ruolo !== 'admin');
  await caricaChiusure();
  if (io.ruolo === 'admin') { avviaControlloRichieste(); return vistaAdmin(); }
  $('#menu').replaceChildren(h('button', { class: 'attivo' }, 'I miei incarichi'));
  avviaControlloNotifiche();
  return vistaOperatore();
}

$('#cerca').addEventListener('input', applicaRicerca);
const TEMI = { auto: 'automatico', chiaro: 'chiaro', scuro: 'scuro' };
let tema = 'auto';
try { tema = localStorage.getItem('tema') || 'auto'; } catch { /* archivio non disponibile */ }
function applicaTema() {
  if (tema === 'auto') delete document.documentElement.dataset.tema; else document.documentElement.dataset.tema = tema;
  $('#tema').replaceChildren(h('span', { 'aria-hidden': 'true' }, '◐ '), h('span', { class: 'lbl' }, `Tema: ${TEMI[tema]}`));
  $('#tema').title = `Tema: ${TEMI[tema]} (clic per cambiare)`;
  try { localStorage.setItem('tema', tema); } catch { /* archivio non disponibile */ }
}
$('#tema').addEventListener('click', () => { const k = Object.keys(TEMI); tema = k[(k.indexOf(tema) + 1) % k.length]; applicaTema(); });
applicaTema();
let testoGrande = false;
try { testoGrande = localStorage.getItem('testo') === 'grande'; } catch { /* archivio non disponibile */ }
function applicaTesto() {
  if (testoGrande) document.documentElement.dataset.testo = 'grande'; else delete document.documentElement.dataset.testo;
  $('#testo').setAttribute('aria-pressed', String(testoGrande));
  $('#testo').title = testoGrande ? 'Testo grande: clic per tornare al testo normale' : 'Testo normale: clic per ingrandire';
  try { localStorage.setItem('testo', testoGrande ? 'grande' : 'normale'); } catch { /* archivio non disponibile */ }
}
$('#testo').addEventListener('click', () => { testoGrande = !testoGrande; applicaTesto(); });
applicaTesto();
document.addEventListener('keydown', (ev) => {
  const inCampo = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (ev.key === '/' && !inCampo) { ev.preventDefault(); $('#cerca').focus(); }
  else if (ev.key === 'Escape') { if (inCampo || $('#cerca').value) { $('#cerca').value = ''; applicaRicerca(); } chiudiCassetto(); document.body.classList.remove('menu-aperto'); }
  else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !inCampo && !document.querySelector('dialog[open]') && sezione === 'griglia' && stato.io?.ruolo === 'admin') { ev.preventDefault(); annullaUltima(); }
  else if (ev.altKey && /^[1-8]$/.test(ev.key) && stato.io?.ruolo === 'admin' && stato.io.mfa_ok) { ev.preventDefault(); apri(SEZIONI[Number(ev.key) - 1][0]); }
});

$('#apri-menu').addEventListener('click', () => {
  const aperto = document.body.classList.toggle('menu-aperto');
  $('#apri-menu').setAttribute('aria-expanded', String(aperto));
});
// un tocco fuori dal menu (sullo sfondo scuro) lo chiude
document.body.addEventListener('click', (ev) => { if (ev.target === document.body) document.body.classList.remove('menu-aperto'); });

$('#esci').addEventListener('click', async () => { await prova(() => api('POST', '/api/esci')); stato.csrf = null; document.title = 'Turni ufficio'; document.querySelector('.avviso-flottante')?.remove(); schermataAccesso(); });

// parte dell'operatore
const ORARI = { M: '9:00–13:00', P: '14:30–16:30' };
const NOMI_TIPO = { VERDE: 'Numero verde', 'VERDE ROSSO': 'Numero verde + linea rossa', ROSSO: 'Linea rossa', RECEPTION: 'Reception', SPORTELLO: 'Sportello', ALTRO: 'Altro incarico' };
const fasceAssenza = (t) => (t === 'GIORNO' ? ['M', 'P'] : [t]);
const descrAssenza = (t) => (t === 'GIORNO' ? 'tutto il giorno' : t === 'M' ? 'la mattina' : 'il pomeriggio');
const STATI_ASSENZA = { approvata: ['ok', 'approvata'], in_attesa_admin: ['attesa', 'in attesa di approvazione'], rifiutata: ['no', 'non approvata'] };
function periodoSettimana(lun) {
  const [a1, m1, g1] = lun.split('-').map(Number);
  const [a2, m2, g2] = piu(lun, 4).split('-').map(Number);
  if (a1 !== a2) return `dal ${g1} ${MESI[m1 - 1]} ${a1} al ${g2} ${MESI[m2 - 1]} ${a2}`;
  return m1 !== m2 ? `dal ${g1} ${MESI[m1 - 1]} al ${g2} ${MESI[m2 - 1]} ${a2}` : `dal ${g1} al ${g2} ${MESI[m2 - 1]} ${a2}`;
}
// "RECEPTION 2" -> "Reception 2", "Reana del R." -> "Sportello · Reana del R."
function nomeIncarico(v) {
  const base = NOMI_TIPO[v.tipo] ?? v.tipo;
  const e = String(v.etichetta ?? '').trim();
  if (!e || e.toUpperCase() === v.tipo) return base;
  return e.toUpperCase().startsWith(v.tipo) ? `${base} ${e.slice(v.tipo.length).trim()}` : `${base} · ${e}`;
}
const incaricoOp = (v, sost) => h('div', { class: `incarico-op ${v.tipo.replace(' ', '-')}` },
  h('span', { class: 'sigla' }, SIGLE[v.tipo] ?? ''),
  h('span', { class: 'nome-inc' }, nomeIncarico(v),
    sost ? h('span', { class: 'badge sost', title: 'Incarico in più, al posto di un collega assente' }, 'sostituzione') : null),
  v.ore ? h('span', { class: 'ore' }, `${numIt(v.ore)} h`) : null);
// una mezza giornata dentro un giorno intero è un doppione: la mostro una volta e si annulla insieme
const doppia = (a, tutte) => a.stato === 'approvata' && a.tipo !== 'GIORNO' && tutte.some((b) => b.stato === 'approvata' && b.tipo === 'GIORNO' && b.data === a.data);
const giornoDopo = (iso) => { let d = piu(iso, 1); while (giornoDi(d) > 4 || chiuso(d)) d = piu(d, 1); return d; };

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
  return h('span', { class: 'contatori' }, voci.length
    ? voci.map(([, b, t]) => h('span', { class: 'contatore' }, h('b', null, b), ` ${t}`))
    : h('span', { class: 'contatore' }, saltati ? 'Nessun incarico da fare: sei assente' : 'Nessun incarico in questa settimana'));
}

function cartaGiorno(g, ricarica) {
  const oggiIso = oggi();
  // ufficio chiuso: niente incarichi, solo il motivo
  if (g.chiuso) {
    return h('section', { class: `giorno-op chiuso${g.data === oggiIso ? ' oggi' : ''}`, 'aria-label': dataLunga(g.data) },
      h('header', { class: 'testa-giorno' }, h('span', { class: 'data' }, dataLunga(g.data)), g.data === oggiIso ? h('span', { class: 'badge oggi' }, 'oggi') : null),
      h('div', { class: 'ufficio-chiuso' }, h('b', null, 'Ufficio chiuso'), h('span', { class: 'muto' }, g.chiuso)));
  }
  const passato = g.data < oggiIso;
  const assenze = g.assenze.map((a) => ({ ...a, data: g.data }));
  const approvate = assenze.filter((a) => a.stato === 'approvata');
  const inAttesa = assenze.filter((a) => a.stato === 'in_attesa_admin');
  const assente = new Set(approvate.flatMap((a) => fasceAssenza(a.tipo)));
  const attesa = new Set(inAttesa.flatMap((a) => fasceAssenza(a.tipo)));
  const occupate = new Set([...assente, ...attesa]);
  // un "no" della coordinatrice resta visibile finché non c'è una nuova assenza sulle stesse fasce
  const rifiutate = assenze.filter((a) => a.stato === 'rifiutata' && !fasceAssenza(a.tipo).every((f) => occupate.has(f)));
  const fascia = (f) => {
    const voci = [...g.incarichi.filter((i) => i.fascia === f).map((i) => incaricoOp(i, false)), ...g.sostituzioni.filter((s) => s.fascia === f).map((s) => incaricoOp(s, true))];
    return h('div', { class: `fascia-op${assente.has(f) ? ' assente' : ''}` },
      h('div', { class: 'testa-fascia' }, h('span', null, f === 'M' ? 'Mattina' : 'Pomeriggio'), h('span', { class: 'orario' }, ORARI[f]),
        assente.has(f) ? h('span', { class: 'badge no' }, 'assente') : attesa.has(f) ? h('span', { class: 'badge attesa' }, 'in attesa') : null),
      voci.length ? voci : h('div', { class: 'libero' }, 'Nessun incarico'),
      assente.has(f) && voci.length ? h('div', { class: 'aiuto' }, 'Sei assente: a chi ti sostituisce pensa la coordinatrice.') : null);
  };
  const togli = (a) => (passato ? null : h('button', { type: 'button', class: 'no-stampa', onclick: async () => {
    const approvata = a.stato === 'approvata';
    const ok = await conferma(approvata
      ? `Annulli l'assenza approvata di ${dataFrase(g.data)} (${descrAssenza(a.tipo)})? Tornerai presente e la coordinatrice riceve un avviso.`
      : `Ritiri la richiesta di assenza di ${dataFrase(g.data)} (${descrAssenza(a.tipo)})? La coordinatrice viene avvisata.`);
    if (!ok) return;
    const insieme = a.tipo === 'GIORNO' && approvata ? approvate : [a];
    for (const x of insieme) if (!(await prova(() => api('DELETE', `/api/assenze/${x.id}`)))) { ricarica(); return; }
    messaggio(approvata ? 'Assenza annullata' : 'Richiesta ritirata');
    ricarica();
  } }, a.stato === 'approvata' ? 'Annulla' : 'Ritira'));
  const riga = (classe, testo, azione) => h('div', { class: `stato-assenza ${classe}` }, h('span', null, testo), azione);
  const piede = [
    ...approvate.filter((a) => !doppia(a, approvate)).map((a) => riga('ok', `Assenza approvata: ${descrAssenza(a.tipo)}`, togli(a))),
    ...inAttesa.map((a) => riga('attesa', `Richiesta inviata (${descrAssenza(a.tipo)}): in attesa di approvazione${a.motivo ? ` · ${a.motivo}` : ''}`, togli(a))),
    ...(passato ? [] : rifiutate.map((a) => riga('no', `Richiesta non approvata (${descrAssenza(a.tipo)})${a.motivazione ? `: ${a.motivazione}` : ''}`, null))),
  ];
  const puoSegnare = !passato && !(occupate.has('M') && occupate.has('P'));
  const testoSegna = !occupate.size ? 'Chiedi assenza' : occupate.has('M') ? 'Chiedi anche il pomeriggio' : 'Chiedi anche la mattina';
  return h('section', { class: `giorno-op${g.data === oggiIso ? ' oggi' : ''}${passato ? ' passato' : ''}`, 'aria-label': dataLunga(g.data) },
    h('header', { class: 'testa-giorno' }, h('span', { class: 'data' }, dataLunga(g.data)),
      g.data === oggiIso ? h('span', { class: 'badge oggi' }, 'oggi') : passato ? h('span', { class: 'muto' }, 'passato') : null),
    h('div', { class: 'fasce-op' }, fascia('M'), fascia('P')),
    piede.length || puoSegnare ? h('footer', { class: 'piede-giorno' }, piede,
      puoSegnare ? h('button', { type: 'button', class: 'segna no-stampa', onclick: () => dialogoAssenza(g.data, ricarica, occupate) }, testoSegna) : null) : null);
}

// chiedere un'assenza: un giorno o più giorni di fila (salto sabato e domenica). La coordinatrice deve approvarla
// niente «Malattia» o «Visita medica»: sono dati sulla salute e alla coordinatrice non servono. «Assenza» basta
const MOTIVI = ['Ferie', 'Permesso', 'Assenza', 'Altro'];
function dialogoAssenza(dataIniziale, ricarica, occupate = new Set()) {
  const min = oggi();
  const unGiorno = occupate.size > 0; // mezza giornata già chiesta: posso completare solo quel giorno
  const dal = h('input', { type: 'date', value: dataIniziale, min, required: true, disabled: unGiorno });
  const al = h('input', { type: 'date', value: dataIniziale, min });
  const opzioni = [['GIORNO', 'Tutto il giorno', ''], ['M', 'Solo la mattina', ORARI.M], ['P', 'Solo il pomeriggio', ORARI.P]]
    .filter(([t]) => (t === 'GIORNO' ? !occupate.size : !occupate.has(t)));
  let tipo = opzioni[0][0];
  const scelte = opzioni.map(([t, testo, orario]) => h('label', { class: 'opzione' },
    h('input', { type: 'radio', name: 'tipo-assenza', value: t, checked: t === tipo, onchange: () => { tipo = t; aggiorna(); } }),
    h('span', null, testo), orario ? h('span', { class: 'muto' }, orario) : null));
  const motivo = h('select', { id: 'as-motivo', onchange: () => aggiorna() }, MOTIVI.map((m) => h('option', { value: m }, m)));
  const nota = h('input', { id: 'as-nota', maxlength: 150, autocomplete: 'off', placeholder: 'Aggiungi una nota per la coordinatrice (facoltativa)' });
  nota.addEventListener('input', () => aggiorna());
  const testoMotivo = () => {
    const n = nota.value.trim();
    return motivo.value === 'Altro' ? n : n ? `${motivo.value}: ${n}` : motivo.value;
  };
  const esito = h('div', { class: 'esito' });
  const btn = h('button', { class: 'primario' }, 'Invia richiesta');
  const fine = () => (unGiorno || !al.value || al.value < dal.value ? dal.value : al.value);
  const giorni = () => {
    const out = [];
    if (!dal.value) return out;
    for (let d = dal.value; d <= fine() && out.length < 80; d = piu(d, 1)) if (giornoDi(d) < 5 && !chiuso(d)) out.push(d);
    return out;
  };
  function aggiorna() {
    const l = giorni();
    let errore = '';
    nota.placeholder = motivo.value === 'Altro' ? 'Scrivi il motivo (obbligatorio)' : 'Aggiungi una nota per la coordinatrice (facoltativa)';
    if (!dal.value) errore = 'Scegli il giorno';
    else if (dal.value < min) errore = 'Non puoi chiedere assenze nei giorni passati: rivolgiti alla coordinatrice';
    else if (!unGiorno && al.value && al.value < dal.value) errore = 'Il giorno finale viene prima di quello iniziale';
    else if (!l.length) errore = chiuso(dal.value) ? `Quel giorno l'ufficio è chiuso (${chiuso(dal.value)})` : 'Sabato e domenica non sono giorni lavorativi';
    else if ((Date.parse(fine()) - Date.parse(dal.value)) / 864e5 > 62) errore = 'Puoi chiedere al massimo 2 mesi alla volta';
    else if (testoMotivo().length < 2) errore = 'Scrivi il motivo: scegli «Altro» e descrivilo';
    esito.className = `esito ${errore ? 'err' : 'ok'}`;
    esito.textContent = errore || (l.length === 1
      ? `Chiedi di essere assente ${dataFrase(l[0])}, ${descrAssenza(tipo)}`
      : `Chiedi ${l.length} giorni lavorativi di assenza, da ${dataFrase(l[0])} a ${dataFrase(l[l.length - 1])}, ${descrAssenza(tipo)} (sabato, domenica e giorni di chiusura esclusi)`);
    btn.disabled = Boolean(errore);
    btn.textContent = l.length > 1 ? `Invia richiesta (${l.length} giorni)` : 'Invia richiesta';
  }
  dal.addEventListener('input', () => { if (al.value && al.value < dal.value) al.value = dal.value; aggiorna(); });
  al.addEventListener('input', aggiorna);
  const d = h('dialog', { class: 'dialogo-assenza' }, h('form', { method: 'dialog', onsubmit: async (ev) => {
    ev.preventDefault();
    const l = giorni();
    if (!l.length) return;
    btn.disabled = true; btn.textContent = 'Invio in corso…';
    const esiti = { richieste: [], gia: [], errori: [] };
    let gruppo; // i giorni chiesti insieme restano insieme, così li approva in una volta
    for (const data of l) {
      try {
        const r = await api('POST', '/api/assenze', { data, tipo, motivo: testoMotivo(), gruppo });
        gruppo ??= r.id;
        esiti.richieste.push(data);
      } catch (e) {
        if (e.codice === 'DUPLICATA') esiti.gia.push(data);
        else esiti.errori.push(`${dataLunga(data)}: ${e.message}`);
      }
    }
    d.close();
    mostraEsitoAssenze(esiti, tipo);
    ricarica();
  } },
  h('h3', null, unGiorno ? `Chiedi un'assenza: ${dataLunga(dataIniziale)}` : 'Chiedi un\'assenza'),
  h('fieldset', { class: 'scelte-assenza' }, h('legend', null, 'Quando non ci sei?'), scelte),
  unGiorno ? null : h('div', { class: 'date-assenza' },
    h('label', null, 'Dal giorno', dal),
    h('label', null, 'Al giorno (solo se sono più giorni)', al)),
  h('label', { for: 'as-motivo' }, 'Motivo'), motivo,
  h('label', { for: 'as-nota' }, 'Nota'), nota,
  h('div', { class: 'aiuto' }, 'Non scrivere motivi di salute: per la privacy il sito li rifiuta, alla coordinatrice basta sapere che ci sei o no.'),
  esito,
  h('p', { class: 'aiuto' }, 'La coordinatrice deve approvare ogni richiesta. Finché non risponde i tuoi incarichi restano tuoi; la risposta la vedi in questa pagina.'),
  h('div', { class: 'riga' }, btn, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  d.addEventListener('close', () => d.remove());
  mostraModale(d); aggiorna();
}

function mostraEsitoAssenze({ richieste, gia, errori }) {
  if (richieste.length === 1 && !gia.length && !errori.length) {
    messaggio('Richiesta inviata alla coordinatrice: ora aspetta la sua approvazione', false, 6000);
    return;
  }
  const elenco = (l) => h('ul', null, l.map((x) => h('li', null, isoValida(x) ? dataLunga(x) : x)));
  const d = dialogo(richieste.length ? 'Richiesta inviata alla coordinatrice' : 'Richiesta non inviata',
    richieste.length ? h('div', { class: 'esito ok' }, h('b', null, `Giorni richiesti (${richieste.length})`), elenco(richieste),
      h('div', null, 'La coordinatrice deve approvarla. La risposta compare nella tua pagina.')) : null,
    gia.length ? h('div', { class: 'esito' }, h('b', null, `Erano già segnati (${gia.length})`), elenco(gia)) : null,
    errori.length ? h('div', { class: 'esito err' }, h('b', null, `Non inviati (${errori.length})`), elenco(errori)) : null,
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Ho capito')));
}

// le tue assenze e richieste: i giorni lavorativi di fila con lo stesso stato diventano una riga ("dal ... al ...")
function pannelloAssenze(elenco, settimana, ricarica) {
  const prossime = elenco.filter((a) => a.data >= oggi());
  const gruppi = [];
  for (const a of prossime.filter((x) => !doppia(x, prossime))) {
    // un doppione (mezza giornata dentro il giorno intero) si annulla insieme
    const ids = [a.id, ...prossime.filter((x) => x !== a && x.data === a.data && doppia(x, prossime)).map((x) => x.id)];
    const g = gruppi.find((x) => x.tipo === a.tipo && x.stato === a.stato && x.motivo === a.motivo && giornoDopo(x.al) === a.data);
    if (g) { g.al = a.data; g.n += 1; g.ids.push(...ids); } else gruppi.push({ dal: a.data, al: a.data, tipo: a.tipo, stato: a.stato, motivo: a.motivo, motivazione: a.motivazione, n: 1, ids });
  }
  // annulla o ritira tutta la richiesta, la coordinatrice riceve un avviso
  const togli = async (g) => {
    const approvata = g.stato === 'approvata';
    const periodo = g.n === 1 ? dataFrase(g.dal) : `da ${dataFrase(g.dal)} a ${dataFrase(g.al)}`;
    const ok = await conferma(approvata
      ? `Annulli l'assenza approvata (${periodo})? Torni presente e la coordinatrice riceve un avviso.`
      : `Ritiri la richiesta di assenza (${periodo})? La coordinatrice viene avvisata.`);
    if (!ok) return;
    for (const id of g.ids) if (!(await prova(() => api('DELETE', `/api/assenze/${id}`)))) { ricarica(); return; }
    messaggio(approvata ? 'Assenza annullata: la coordinatrice è stata avvisata' : 'Richiesta ritirata: la coordinatrice è stata avvisata');
    ricarica();
  };
  const inAttesa = gruppi.filter((g) => g.stato === 'in_attesa_admin').length;
  return h('section', { class: 'pannello prossime-assenze no-stampa' },
    h('h2', null, 'Le tue assenze e richieste'),
    inAttesa ? h('div', { class: 'allerta' }, `${inAttesa} ${inAttesa === 1 ? 'richiesta aspetta' : 'richieste aspettano'} la risposta della coordinatrice.`) : null,
    gruppi.length ? h('ul', { class: 'lista-assenze' }, gruppi.map((g) => {
      const [classe, testo] = STATI_ASSENZA[g.stato] ?? ['', g.stato];
      return h('li', null,
        h('span', { class: 'quando' }, g.n === 1 ? dataLunga(g.dal) : `da ${dataFrase(g.dal)} a ${dataFrase(g.al)}`),
        h('span', { class: 'cosa' }, g.n === 1 ? descrAssenza(g.tipo) : `${g.n} giorni, ${descrAssenza(g.tipo)}`),
        h('span', { class: `badge ${classe}` }, testo),
        lunedi(g.dal) !== settimana ? h('button', { type: 'button', class: 'link', onclick: () => vistaOperatore(lunedi(g.dal)) }, 'Vai alla settimana →') : null,
        g.stato === 'rifiutata' ? null : h('button', { type: 'button', class: 'annulla-gruppo', onclick: () => togli(g) }, g.stato === 'approvata' ? 'Annulla' : 'Ritira'),
        g.motivo || g.motivazione ? h('span', { class: 'muto note-assenza' },
          g.motivo ? `Motivo: ${g.motivo}` : '', g.motivo && g.motivazione ? ' · ' : '', g.motivazione ? `Risposta: ${g.motivazione}` : '') : null);
    })) : h('p', { class: 'muto' }, 'Nessuna assenza o richiesta nei prossimi 4 mesi.'));
}

// avvisi per chi deve sostituire: restano in cima alla pagina finché non preme «Ho visto»
let timerNotifiche = null;
function boxNotifiche() {
  const l = stato.notifiche || [];
  if (!l.length) return null;
  const nuove = l.filter((n) => n.tipo === 'sostituzione_assegnata');
  const tolte = l.filter((n) => n.tipo === 'sostituzione_tolta');
  const riga = (n) => {
    const d = n.dettaglio;
    return h('li', null,
      h('b', null, `${dataLunga(d.data)}, ${d.fascia === 'M' ? 'mattina' : 'pomeriggio'}`), h('span', { class: 'muto' }, ` (${ORARI[d.fascia]})`), ' · ',
      nomeIncarico(d), d.ore ? ` · ${numIt(d.ore)} h` : '',
      // al posto di chi e perché
      d.assente ? h('div', { class: 'chi-assente' }, n.tipo === 'sostituzione_tolta'
        ? `Era al posto di ${d.assente}: ${d.perche === 'assenza_annullata' ? "l'assenza è stata annullata" : d.perche === 'ufficio_chiuso' ? "quel giorno l'ufficio è chiuso" : 'la coordinatrice ha cambiato la decisione'}`
        : `Al posto di ${d.assente}${d.motivo ? ` · motivo dell'assenza: ${d.motivo}` : ''}`) : null,
      lunedi(d.data) !== stato.settimanaOp ? h('button', { type: 'button', class: 'link', onclick: () => vistaOperatore(lunedi(d.data)) }, 'Vai alla settimana →') : null);
  };
  return h('div', { class: 'allerta notifica-op no-stampa', role: 'status' },
    h('div', { class: 'testa-allerta' }, h('strong', null, 'Novità sui tuoi incarichi'),
      h('button', { class: 'primario', onclick: vistoNotifiche }, 'Ho visto')),
    nuove.length ? h('div', { class: 'blocco-notifica' },
      h('b', null, nuove.length === 1 ? 'Hai un incarico in più (stai sostituendo un collega assente):' : `Hai ${nuove.length} incarichi in più (stai sostituendo un collega assente):`),
      h('ul', null, nuove.map(riga))) : null,
    tolte.length ? h('div', { class: 'blocco-notifica' },
      h('b', null, tolte.length === 1 ? 'Questo incarico in più non devi più farlo:' : 'Questi incarichi in più non devi più farli:'),
      h('ul', null, tolte.map(riga))) : null);
}
function disegnaNotifiche() {
  const n = (stato.notifiche || []).length;
  document.title = n ? `(${n}) Turni ufficio` : 'Turni ufficio';
  const box = $('#banner-notifiche');
  if (box) box.replaceChildren(...[boxNotifiche()].filter(Boolean));
}
async function vistoNotifiche() {
  const ids = (stato.notifiche || []).map((n) => n.id);
  if (!ids.length || !(await prova(() => api('POST', '/api/notifiche/lette', { ids })))) return;
  stato.notifiche = [];
  disegnaNotifiche();
  messaggio('Fatto: la coordinatrice può vedere che hai letto l\'avviso');
}
// ogni mezzo minuto guardo se la coordinatrice ha deciso qualcosa per l'operatore, senza ricaricare la pagina
function avviaControlloNotifiche() {
  clearInterval(timerNotifiche);
  timerNotifiche = setInterval(controllaNotifiche, 30000);
}
async function controllaNotifiche() {
  if (!stato.csrf || stato.io?.ruolo !== 'operatore') return;
  const nuove = await api('GET', '/api/notifiche').catch(() => null);
  if (!nuove) return;
  const viste = new Set((stato.notifiche || []).map((n) => n.id));
  const arrivate = nuove.filter((n) => !viste.has(n.id));
  stato.notifiche = nuove;
  disegnaNotifiche();
  if (!arrivate.length) return;
  messaggio(arrivate.some((n) => n.tipo === 'sostituzione_assegnata') ? 'Hai un nuovo incarico in più: guarda l\'avviso in alto' : 'Un incarico in più è stato tolto: guarda l\'avviso in alto', false, 10000);
  if (!document.querySelector('dialog[open]')) vistaOperatore(stato.settimanaOp);
}

async function vistaOperatore(da = lunedi(oggi())) {
  stato.settimanaOp = da;
  const [dati, assenze, notifiche] = await Promise.all([
    prova(() => api('GET', `/api/miei-incarichi?da=${da}`)),
    api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 120)}`).catch(() => []),
    api('GET', '/api/notifiche').catch(() => stato.notifiche || []),
  ]);
  if (!dati) return;
  stato.notifiche = notifiche;
  const ricarica = () => vistaOperatore(da);
  if (dati.nome) $('#utente').textContent = dati.nome;
  let primo = oggi();
  while (giornoDi(primo) > 4) primo = piu(primo, 1);
  const questa = lunedi(oggi());
  const periodo = periodoSettimana(da);
  mostra(
    h('div', { class: 'testata' },
      h('div', null, h('div', { class: 'percorso' }, 'Turni ufficio / I miei incarichi'),
        h('h1', null, dati.nome ? `Ciao, ${dati.nome}` : 'I miei incarichi'),
        h('div', { class: 'sottotitolo' }, 'I tuoi incarichi giorno per giorno. Se non ci sei, chiedi l\'assenza: la coordinatrice la approva e la risposta compare qui.'),
        h('div', { class: 'stampa-periodo' }, `Settimana ${periodo} · settimana tipo ${dati.settimana_tipo}`)),
      h('div', { class: 'riga no-stampa' },
        h('button', { class: 'primario', onclick: () => dialogoAssenza(primo, ricarica) }, '+ Chiedi un\'assenza'),
        h('button', { onclick: () => print() }, 'Stampa'))),
    h('div', { id: 'banner-notifiche' }),
    h('div', { class: 'barra-strumenti barra-settimana' },
      h('div', { class: 'gruppo' },
        h('button', { 'aria-label': 'Settimana precedente', title: 'Settimana precedente', onclick: () => vistaOperatore(piu(da, -7)) }, '◀'),
        h('button', { disabled: da === questa, onclick: () => vistaOperatore(questa) }, 'Questa settimana'),
        h('button', { 'aria-label': 'Settimana successiva', title: 'Settimana successiva', onclick: () => vistaOperatore(piu(da, 7)) }, '▶')),
      h('span', { class: 'periodo' }, `Settimana ${periodo}`, h('span', { class: 'muto' }, ` · settimana tipo ${dati.settimana_tipo}`),
        da === questa ? h('span', { class: 'badge oggi' }, 'in corso') : null),
      riepilogoSettimana(dati.giorni)),
    h('div', { class: 'settimana-op' }, dati.giorni.map((g) => cartaGiorno(g, ricarica))),
    pannelloAssenze(assenze, da, ricarica));
  disegnaNotifiche();
}

// parte della coordinatrice
const SEZIONI = [
  ['griglia', 'Griglia settimane tipo'], ['richieste', 'Assenze e richieste'], ['proposte', 'Proposte del giorno'],
  ['rotazione', 'Rotazione nuovo ciclo'], ['riepilogo', 'Riepilogo mensile'], ['operatori', 'Operatori e inviti'], ['impostazioni', 'Impostazioni'], ['registro', 'Registro modifiche'],
];
let sezione = 'griglia';
let aperte = ['griglia'];
const SOTTOTITOLI = {"griglia":"Assegnazioni per operatore, giorno e fascia (M = mattina, P = pomeriggio)","richieste":"Richieste di assenza da approvare, inserimento e annullo delle assenze","proposte":"Riassegnazioni proposte per le assenze del giorno","rotazione":"Conteggi per ciclo, ore extra e proposta di nuova assegnazione","riepilogo":"Assenze, ore di numero verde e sostituzioni di ogni operatore in un mese, da stampare","operatori":"Chi lavora in ufficio, chi ha l'accesso al sito e chi va ancora invitato","impostazioni":"Le regole che il programma usa per le assenze, il numero verde e il ciclo delle settimane","registro":"Storico delle modifiche (a catena di hash, non alterabile)"};
const titoloSezione = (k) => SEZIONI.find(([x]) => x === k)[1];
// modifiche non salvate (impostazioni): prima di cambiare schermata chiedo conferma
async function puoiLasciare() {
  if (!stato.nonSalvato?.()) return true;
  if (!(await conferma('Hai cambiato delle impostazioni senza salvarle. Vuoi uscire e perdere le modifiche?'))) return false;
  stato.nonSalvato = null;
  return true;
}
window.addEventListener('beforeunload', (ev) => { if (stato.nonSalvato?.()) { ev.preventDefault(); ev.returnValue = ''; } });
async function apri(k) {
  if (k === sezione && stato.nonSalvato?.()) return; // sono già qui: ricaricare farebbe perdere le modifiche
  if (k !== sezione && !(await puoiLasciare())) return;
  if (!aperte.includes(k)) aperte.push(k);
  sezione = k; vistaAdmin();
}
async function chiudiScheda(k) {
  if (aperte.length === 1) return;
  if (k === sezione && !(await puoiLasciare())) return;
  aperte = aperte.filter((x) => x !== k);
  if (sezione === k) sezione = aperte[aperte.length - 1];
  vistaAdmin();
}

async function vistaAdmin() {
  document.body.classList.remove('menu-aperto');
  chiudiCassetto();
  stato.dopoRicerca = null;
  stato.nonSalvato = null;
  const cambio = stato.ultimaSezione !== sezione;
  const y = cambio ? 0 : app().scrollTop;
  const testata = () => h('div', { class: 'testata' }, h('div', null, h('div', { class: 'percorso' }, 'Turni ufficio / ', titoloSezione(sezione)), h('h1', null, titoloSezione(sezione)), h('div', { class: 'sottotitolo' }, SOTTOTITOLI[sezione])));
  // scheletro grigio mentre arrivano i dati (solo se cambio sezione, sennò la pagina salta)
  if (cambio) mostra(testata(), h('div', { class: 'pannello scheletro', 'aria-busy': 'true', 'aria-label': 'Caricamento' }, Array.from({ length: 7 }, () => h('div', { class: 'barra-s' }))));
  stato.operatori = (await prova(() => api('GET', '/api/operatori'))) || [];
  stato.imp = (await prova(() => api('GET', '/api/impostazioni'))) || {};
  // se nel frattempo la sessione è scaduta sono già tornato all'accesso, non ridisegno la pagina sopra
  if (!stato.csrf) return;
  // la prima volta la griglia si apre sulla settimana tipo di questa settimana
  if (!stato.settimanaIniziale) { stato.settimanaIniziale = true; settimanaGriglia = settimanaTipoDi(oggi()) ?? 1; }
  const [avvisi, richieste, annulli, io] = await Promise.all([calcolaAvvisi(), api('GET', '/api/richieste').catch(() => []), api('GET', '/api/avvisi').catch(() => []), api('GET', '/api/io').catch(() => null)]);
  [stato.avvisi, stato.richieste, stato.annulli] = [avvisi, richieste, annulli];
  if (io && stato.io) stato.io.registro_ok = io.registro_ok;
  disegnaMenu();
  $('#schede').replaceChildren(...aperte.map((k) => h('div', { class: `scheda-tab${k === sezione ? ' attiva' : ''}` },
    h('button', { onclick: () => apri(k) }, titoloSezione(k)),
    aperte.length > 1 ? h('button', { class: 'chiudi', 'aria-label': `Chiudi ${titoloSezione(k)}`, onclick: () => chiudiScheda(k) }, '×') : null)));
  const corpo = h('div', { class: 'pannello' });
  const f = { griglia: sGriglia, richieste: sRichieste, proposte: sProposte, rotazione: sRotazione, riepilogo: sRiepilogo, operatori: sOperatori, impostazioni: sImpostazioni, registro: sRegistro }[sezione];
  await f(corpo);
  // avviso sugli incarichi da coprire: nelle richieste lo metto solo se c'è qualcosa da decidere
  if (sezione === 'griglia' || sezione === 'proposte' || (sezione === 'richieste' && stato.avvisi.length)) corpo.prepend(bloccoAvvisi());
  const primo = corpo.querySelector(':scope > h2');
  if (primo && primo.textContent.length < 40) primo.remove();
  // richieste da approvare: avviso in cima a ogni schermata, con il motivo
  mostra(testata(), h('div', { id: 'banner-richieste' }), corpo);
  disegnaBannerRichieste();
  app().scrollTop = y;
  stato.ultimaSezione = sezione;
  applicaRicerca();
  if (stato.focusCella) { document.querySelector(`td[data-k="${stato.focusCella}"]`)?.focus(); stato.focusCella = null; }
}

let settimanaGriglia = 1;
// sigle: il colore non basta (stampa in bianco e nero, daltonismo)
const SIGLE = { VERDE: 'V', 'VERDE ROSSO': 'V+R', ROSSO: 'R', RECEPTION: 'REC', SPORTELLO: 'SP', ALTRO: 'ALT' };
const storiaGriglia = []; // modifiche di questa sessione, per "annulla ultima modifica"
let trascinata = null;
const testoCella = (c) => (c?.tipo ? [c.tipo, c.etichetta && c.etichetta !== c.tipo ? c.etichetta : '', c.ore ? `${c.ore}h` : ''].filter(Boolean).join(' ') : 'vuota');
const fasciaEstesa = (f) => (f === 'M' ? 'mattina' : 'pomeriggio');
function settimanaTipoDi(iso) {
  const a = stato.imp?.ancora_ciclo;
  return a ? tipoSettimana(iso, a) : null;
}
// lunedì di questa settimana (se è quella) oppure della prossima volta in cui la settimana tipo n si ripete
function lunediSettimanaTipo(n) {
  const att = lunedi(oggi());
  const corr = settimanaTipoDi(att);
  return corr ? piu(att, 7 * ((((n - corr) % 3) + 3) % 3)) : null;
}

// la griglia è il modello: una cella vale in tutte le settimane tipo N. Se in quei giorni la persona è assente chiedo conferma
async function confermaImpatto(o, giorno, fascia, prima, nuovo) {
  if (testoCella(prima) === testoCella(nuovo)) return true;
  const assenze = await api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 84)}`).catch(() => []);
  const toccate = assenze.filter((x) => x.stato === 'approvata' && x.operatore_id === o.id && giornoDi(x.data) === giorno
    && tipoSettimana(x.data, stato.imp.ancora_ciclo) === settimanaGriglia && fasceAssenza(x.tipo).includes(fascia));
  if (!toccate.length) return true;
  return conferma(`${o.nome} è assente ${toccate.slice(0, 4).map((x) => dataFrase(x.data)).join(', ')}${toccate.length > 4 ? ' e altri giorni' : ''}: cambiando questa cella cambiano gli incarichi da coprire in quei giorni, anche dove hai già deciso i sostituti. Vuoi continuare?`);
}

// prima di stampare o esportare: se la griglia ha degli avvisi li mostro, così non esce un foglio sbagliato senza che me ne accorga
function controllaPoi(frasi, azione, verbo) {
  if (!frasi.length) return azione();
  const d = dialogo('Attenzione: la griglia ha degli avvisi',
    h('p', null, `Prima di ${verbo} guarda cosa non torna:`),
    h('ul', null, frasi.map((f) => h('li', null, virgola(f)))),
    h('div', { class: 'riga' },
      h('button', { class: 'primario', onclick: () => { d.close(); azione(); } }, `${verbo[0].toUpperCase()}${verbo.slice(1)} comunque`),
      h('button', { onclick: () => d.close() }, 'Torna alla griglia')));
}

async function salvaCella(o, giorno, fascia, prima, nuovo, annullando = false) {
  if (!annullando && !(await confermaImpatto(o, giorno, fascia, prima, nuovo))) return false;
  const corpo = { settimana_tipo: settimanaGriglia, giorno, fascia, operatore_id: o.id, tipo: nuovo?.tipo || '', etichetta: nuovo?.etichetta ?? '', ore: Number(nuovo?.ore ?? 0), forza_tetto: Boolean(nuovo?.forza_tetto) };
  try { await api('PUT', '/api/griglia', corpo); } catch (e) {
    if (e.codice === 'TETTO_SUPERATO' && await conferma(`${e.message}. Vuoi salvare comunque?`)) return salvaCella(o, giorno, fascia, prima, { ...nuovo, forza_tetto: true }, annullando);
    messaggio(e.message, true);
    return false;
  }
  const copia = (c) => (c?.tipo ? { tipo: c.tipo, etichetta: c.etichetta ?? '', ore: c.ore ?? 0 } : null);
  if (!annullando) storiaGriglia.push({ settimana: settimanaGriglia, o, giorno, fascia, prima: copia(prima), dopo: copia(nuovo) });
  const a = testoCella(prima), b = testoCella(nuovo);
  messaggio(annullando ? `Annullato: ${o.nome}, ${GIORNI[giorno]} ${fascia} torna "${b}"` : a === b ? 'Nessuna differenza' : `${o.nome}, ${GIORNI[giorno]} ${fascia}: ${a} → ${b} (modello: vale in tutte le settimane tipo ${settimanaGriglia})`, false, 5000);
  stato.focusCella = `${o.id}|${giorno}|${fascia}`;
  await vistaAdmin();
  return true;
}
async function annullaUltima() {
  const u = storiaGriglia.pop();
  if (!u) { messaggio('Niente da annullare'); return; }
  settimanaGriglia = u.settimana;
  await salvaCella(u.o, u.giorno, u.fascia, u.dopo, u.prima ? { ...u.prima, forza_tetto: true } : null, true);
}

const PERIODI_MODIFICHE = { 0: 'nessuna', 7: 'ultimi 7 giorni', 30: 'ultimi 30 giorni', 90: 'ultimi 3 mesi' };
const breve = (x) => `${SIGLE[x.tipo] ?? x.tipo}${x.etichetta && x.etichetta !== x.tipo ? ` ${x.etichetta}` : ''}${x.ore ? ` ${x.ore}h` : ''}`;

// categorie dei cambiamenti: ognuna ha un colore e si può nascondere
const CATEGORIE_CAMBI = { sost: 'Sostituzioni', attesa: 'Da decidere', scoperto: 'Lasciati scoperti', modifica: 'Modifiche alla griglia' };
const MODI_FRECCE = { scelta: 'Solo quella scelta', tutte: 'Tutte', nessuna: 'Nessuna' };

// crea 15 operatori inventati e tre settimane tipo giuste (36 h di verde, 5 rosse, 5 reception): solo a programma vuoto
async function caricaDatiDemo() {
  if (!(await conferma('Creo 15 operatori inventati e tre settimane tipo di esempio, per fare una prova. Quando vuoi li togli con «Togli tutto» in Impostazioni. Continuare?'))) return;
  const r = await prova(() => api('POST', '/api/dati-demo', {}));
  if (!r) return;
  storiaGriglia.length = 0;
  messaggio(`Creati ${r.operatori} operatori e ${r.celle} incarichi di prova`);
  vistaAdmin();
}

// piccola guida con le parole del lavoro, non quelle del programma
function aiutoBreve() {
  const d = dialogo('Come funziona, in breve',
    h('ul', { class: 'lista-semplice' },
      h('li', null, h('b', null, 'La griglia è il modello'), ': tre settimane tipo che si ripetono. Se cambi una cella cambi tutte le settimane uguali.'),
      h('li', null, h('b', null, 'Quando qualcuno è assente'), ': l\'operatore chiede l\'assenza e la richiesta arriva a te; la approvi o la rifiuti.'),
      h('li', null, h('b', null, 'Se restano incarichi scoperti'), ': in «Proposte del giorno» il programma propone chi sostituisce. Controlli e confermi.'),
      h('li', null, h('b', null, 'Chi sostituisce'), ' trova l\'incarico in più nella sua pagina e preme «Ho visto»: tu vedi se l\'ha visto.'),
      h('li', null, h('b', null, 'Fine mese'), ': il «Riepilogo mensile» ha ore, assenze e sostituzioni di ognuno, da stampare.'),
      h('li', null, h('b', null, 'Feste e ponti'), ': i giorni di chiusura si segnano in «Impostazioni».')),
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Ho capito')));
}
function cartaBenvenuto() {
  const nOp = stato.operatori.length;
  const conAccesso = stato.operatori.filter((o) => o.registrato || o.invito_scade).length;
  const passo = (titolo, testo, fatto, azione) => h('li', { class: fatto ? 'fatto' : '' }, h('b', null, `${fatto ? '✓ ' : ''}${titolo}`), h('span', null, testo), azione);
  return h('section', { class: 'benvenuto no-stampa' },
    h('h3', null, nOp ? 'La griglia è ancora vuota' : 'Benvenuta: si parte in tre passi'),
    h('ol', { class: 'lista-passi' },
      passo('Aggiungi gli operatori', nOp ? `Ce ne sono ${nOp}.` : 'Uno alla volta, o tanti insieme (un nome per riga). Se importi l\'Excel (passo 2) si creano da soli.', nOp > 0,
        h('button', { class: nOp ? '' : 'primario', onclick: () => apri('operatori') }, nOp ? 'Vedi gli operatori' : '+ Aggiungi operatori')),
      passo('Compila la griglia', 'A mano: appena hai aggiunto gli operatori compare la tabella, e clicchi una cella per scegliere l\'incarico (reception, verde, sportello…). Se hai già un Excel puoi invece importarlo: i fogli devono chiamarsi «SETT. TIPO 1, 2, 3» e le righe «OPERATORE 1, 2…» (gli operatori mancanti li crea l\'importazione).', false,
        h('div', { class: 'riga' }, h('label', { class: 'file' }, 'Importa Excel', h('input', { type: 'file', accept: '.xlsx', onchange: importaExcel })),
          h('button', { type: 'button', onclick: scaricaModello }, 'Scarica modello'))),
      passo('Crea gli inviti', 'Ogni operatore riceve un codice per registrarsi e vedere i suoi incarichi.', conAccesso > 0,
        h('button', { onclick: () => apri('operatori') }, 'Vai agli inviti'))),
    h('p', { class: 'aiuto' }, 'Prima di cominciare puoi leggere ', h('button', { type: 'button', class: 'link', onclick: aiutoBreve }, 'come funziona, in breve'), '.',
      nOp ? null : h('span', null, ' Vuoi solo provare? ', h('button', { type: 'button', class: 'link', onclick: caricaDatiDemo }, 'Carica dei dati di prova'), '.')));
}

async function sGriglia(el) {
  const corrente = settimanaTipoDi(oggi());
  const giornoOggi = giornoDi(oggi());
  // "Mostra cambiamenti": guardo una settimana vera, e la settimana tipo è quella di quelle date
  const cambiamenti = Boolean(stato.cambiamenti);
  const lunSel = stato.settimanaCambiamenti || lunedi(oggi());
  if (cambiamenti) settimanaGriglia = settimanaTipoDi(lunSel) ?? settimanaGriglia;
  const lun = cambiamenti ? lunSel : lunedi(oggi());
  // date sotto i giorni: quelle della settimana scelta o, per la settimana tipo, della prossima volta che capita
  const lunVisto = cambiamenti ? lun : lunediSettimanaTipo(settimanaGriglia);
  const evidenziaOggi = (cambiamenti ? lunSel === lunedi(oggi()) : corrente === settimanaGriglia) && giornoOggi < 5;
  const periodo = String(stato.periodoModifiche ?? 7);
  const [celle, sett, modifiche, controlli] = await Promise.all([
    prova(() => api('GET', `/api/griglia/${settimanaGriglia}`)),
    cambiamenti ? api('GET', `/api/cambiamenti?da=${lun}&a=${piu(lun, 4)}`).catch(() => null)
      : evidenziaOggi ? api('GET', `/api/assenze?da=${lun}&a=${piu(lun, 4)}`).then((assenze) => ({ assenze })).catch(() => null) : null,
    cambiamenti && periodo !== '0' ? api('GET', `/api/griglia/${settimanaGriglia}/modifiche?da=${piu(oggi(), -Number(periodo))}`).catch(() => []) : [],
    api('GET', '/api/griglia-controlli').catch(() => null),
  ]);
  const mappa = new Map((celle || []).map((c) => [`${c.operatore_id}|${c.giorno}|${c.fascia}`, c]));
  // controlli sui vincoli: sono avvisi, non blocchi (chi lavora sulla griglia sbaglia in buona fede, deve vederlo subito)
  const ctrl = controlli?.settimane?.find((x) => x.settimana === settimanaGriglia);
  const oltreTetto = new Set((ctrl?.oltre_tetto ?? []).map((x) => x.operatore_id));
  const celleDoppie = new Set((ctrl?.doppioni ?? []).flatMap((d) => d.operatori.map((p) => `${p.id}|${d.giorno}|${d.fascia}`)));
  const avvisiQui = (controlli?.avvisi ?? []).filter((a) => a.startsWith(`Settimana ${settimanaGriglia}:`));
  const problemaCella = (o, c, chiave) => [
    c && (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') && oltreTetto.has(o.id) ? `${o.nome} supera il massimo di ${numIt(controlli.tetto_ore_verde)} h di verde a settimana` : '',
    celleDoppie.has(chiave) ? 'Ci sono due persone sullo stesso incarico nella stessa fascia' : '',
  ].filter(Boolean);
  // assenze della settimana: celle barrate
  const assenti = new Set();
  for (const x of sett?.assenze || []) {
    if (x.stato !== 'approvata') continue;
    for (const f of x.tipo === 'GIORNO' ? ['M', 'P'] : [x.tipo]) assenti.add(`${x.operatore_id}|${giornoDi(x.data)}|${f}`);
  }
  const cambi = cambiamenti ? leggiCambiamenti(sett, modifiche) : { voci: [], segni: new Map(), cambiate: new Map(), frecceTot: 0 };
  const catAttiva = (c) => stato.catCambi?.[c] !== false;
  const modoFrecce = () => stato.frecce ?? (cambi.frecceTot <= 6 ? 'tutte' : 'scelta');
  let anteprimaId = null;
  let frecceOra = [];
  let sceltaOra = null;

  const interruttore = h('button', { class: cambiamenti ? 'primario' : '', 'aria-pressed': String(cambiamenti), title: 'Mostra sostituzioni e modifiche della settimana',
    // accendendolo guardo la settimana vera della settimana tipo che stavo vedendo (non quella di oggi)
    onclick: () => { stato.cambiamenti = !cambiamenti; if (!cambiamenti) stato.settimanaCambiamenti = lunediSettimanaTipo(settimanaGriglia) ?? undefined; stato.voceScelta = null; vistaAdmin(); } }, cambiamenti ? '⇄ Nascondi cambiamenti' : '⇄ Mostra cambiamenti');
  const barra = h('div', { class: 'barra-strumenti no-stampa' },
    cambiamenti ? null : h('span', { class: 'gruppo', role: 'group', 'aria-label': 'Settimana tipo' },
      [1, 2, 3].map((n) => h('button', { class: n === settimanaGriglia ? 'primario' : '', 'aria-pressed': String(n === settimanaGriglia), onclick: () => { settimanaGriglia = n; vistaAdmin(); } },
        `Settimana ${n}`, lunediSettimanaTipo(n) ? h('span', { class: 'date-sett' }, intervalloBreve(lunediSettimanaTipo(n))) : null, n === corrente ? h('span', { class: 'in-corso' }, 'in corso') : null))),
    interruttore,
    h('button', { disabled: !storiaGriglia.length, title: 'Ctrl+Z', onclick: annullaUltima }, storiaGriglia.length ? `↶ Annulla ultima modifica (${storiaGriglia.length})` : '↶ Annulla ultima modifica'),
    h('button', { onclick: () => controllaPoi(avvisiQui, () => window.print(), 'stampare') }, 'Stampa / PDF'),
    h('button', { onclick: () => salvaPng(tab) }, 'Salva immagine'),
    h('button', { onclick: () => controllaPoi(controlli?.avvisi ?? [], esportaExcel, 'esportare') }, 'Esporta Excel'),
    h('button', { onclick: scaricaModello, title: 'File Excel vuoto nel formato giusto, da riempire e poi importare' }, 'Scarica modello'),
    h('label', { class: 'file' }, 'Importa Excel', h('input', { type: 'file', accept: '.xlsx', onchange: importaExcel })));
  // lunedì da cui parte il ciclo: mi serve per controllare che "in corso" sia la settimana giusta
  const notaCiclo = corrente && !cambiamenti ? h('div', { class: 'aiuto no-stampa' },
    `Oggi è ${dataFrase(oggi())}: settimana tipo ${corrente}, perché il ciclo parte dal lunedì ${fmt(stato.imp.ancora_ciclo)}. Sotto ogni giorno c'è la data ${settimanaGriglia === corrente ? 'di questa settimana' : 'della prossima volta che questa settimana si ripete'}. `,
    h('button', { type: 'button', class: 'link', onclick: () => apri('impostazioni') }, 'Non è giusto? Cambia l\'inizio del ciclo')) : null;
  // dico chiaro cosa sto modificando: la settimana tipo vale ogni 3 settimane, non solo per le date che si vedono
  const prossime = [0, 1, 2].map((k) => intervalloBreve(piu(lunediSettimanaTipo(settimanaGriglia) ?? lunedi(oggi()), 21 * k))).join(', ');
  const bannerModello = h('div', { class: 'modello no-stampa', role: 'note' },
    h('div', null, h('b', null, `Stai modificando il modello: settimana tipo ${settimanaGriglia}.`),
      ` Ogni cella che cambi vale per tutte le settimane tipo ${settimanaGriglia} (una ogni 3): le prossime sono ${prossime}.${cambiamenti ? ` Qui stai guardando la settimana vera dal ${fmt(lun)}, ma modificare una cella cambia comunque il modello.` : ''}`),
    h('div', { class: 'riga' }, h('span', { class: 'muto' }, 'Ti serve cambiare un solo giorno?'),
      h('button', { type: 'button', class: 'link', onclick: () => apri('richieste') }, 'Segna un\'assenza'),
      h('button', { type: 'button', class: 'link', onclick: () => apri('proposte') }, 'Scegli il sostituto di quel giorno')));
  const chipVincolo = (testo, ok, titolo) => h('span', { class: `vincolo-chip ${ok ? 'ok' : 'warn'}`, title: titolo ?? null }, ok ? '✓ ' : '⚠ ', testo);
  const strisciaVincoli = ctrl ? h('div', { class: 'vincoli no-stampa', role: 'status', 'aria-label': 'Controlli sulla settimana tipo' },
    h('div', { class: 'chips-vincoli' },
      chipVincolo(`Verde: ${numIt(ctrl.verde)} h su ${numIt(ctrl.obiettivo_verde)}`, ctrl.verde === ctrl.obiettivo_verde, 'Ore di numero verde nella settimana, contro l\'obiettivo delle impostazioni'),
      chipVincolo(`Linee rosse: ${ctrl.rosso} su ${ctrl.obiettivo_rosso}`, ctrl.rosso === ctrl.obiettivo_rosso),
      chipVincolo(`Reception: ${ctrl.reception} su ${ctrl.obiettivo_reception}`, ctrl.reception === ctrl.obiettivo_reception),
      ctrl.oltre_tetto.length ? chipVincolo(`${ctrl.oltre_tetto.length} ${persone(ctrl.oltre_tetto.length)} sopra il tetto di ${numIt(controlli.tetto_ore_verde)} h`, false) : null,
      ctrl.doppioni.length ? chipVincolo(`${ctrl.doppioni.length} ${ctrl.doppioni.length === 1 ? 'incarico con' : 'incarichi con'} due persone`, false, 'Reception o linea rossa assegnata a due persone nella stessa fascia') : null,
      // gli obiettivi di partenza sono quelli di un ufficio di 15 persone: chi ne ha di meno li deve adattare
      ctrl.verde !== ctrl.obiettivo_verde || ctrl.rosso !== ctrl.obiettivo_rosso || ctrl.reception !== ctrl.obiettivo_reception
        ? h('button', { type: 'button', class: 'link', onclick: () => apri('impostazioni') }, 'Gli obiettivi non sono quelli del tuo ufficio? Cambiali in Impostazioni') : null),
    avvisiQui.length ? h('ul', { class: 'vincoli-elenco' }, avvisiQui.map((a) => h('li', null, virgola(a.replace(`Settimana ${settimanaGriglia}: `, ''))))) : null) : null;
  const vaiSettimana = (d) => { stato.settimanaCambiamenti = d; stato.voceScelta = null; vistaAdmin(); };
  const sceltaPeriodo = h('select', { 'aria-label': 'Periodo delle modifiche alla settimana tipo', onchange: () => { stato.periodoModifiche = Number(sceltaPeriodo.value); vistaAdmin(); } },
    Object.entries(PERIODI_MODIFICHE).map(([k, t]) => h('option', { value: k, selected: k === periodo }, t)));
  const barraCambi = cambiamenti ? h('div', { class: 'barra-strumenti barra-cambi no-stampa' },
    h('span', { class: 'gruppo', role: 'group', 'aria-label': 'Settimana' },
      h('button', { 'aria-label': 'Settimana precedente', onclick: () => vaiSettimana(piu(lun, -7)) }, '◀'),
      h('span', { class: 'periodo' }, `${fmt(lun)} – ${fmt(piu(lun, 4))}`),
      h('button', { 'aria-label': 'Settimana successiva', onclick: () => vaiSettimana(piu(lun, 7)) }, '▶')),
    h('button', { onclick: () => vaiSettimana(lunedi(oggi())) }, 'Questa settimana'),
    h('span', { class: 'aiuto' }, `è la settimana tipo ${settimanaGriglia}`),
    h('label', { class: 'inline' }, 'Modifiche alla settimana tipo:', sceltaPeriodo)) : null;

  // filtri per categoria (fanno anche da legenda dei colori) e scelta delle frecce
  const conta = (c) => cambi.voci.filter((v) => v.cat === c).length;
  const chip = Object.entries(CATEGORIE_CAMBI).filter(([c]) => conta(c)).map(([c, nome]) => h('button', {
    type: 'button', class: `chip-cat ${c}`, 'data-cat': c, 'aria-pressed': 'true', title: `Mostra o nascondi: ${nome.toLowerCase()}`,
    onclick: () => { stato.catCambi = { ...stato.catCambi, [c]: !catAttiva(c) }; aggiornaCambi(); },
  }, h('span', { class: `pallino ${c}` }), nome, h('span', { class: 'n' }, conta(c))));
  const segFrecce = cambi.frecceTot ? Object.entries(MODI_FRECCE).map(([m, t]) => h('button', { type: 'button', 'data-modo': m, 'aria-pressed': 'false',
    onclick: () => { stato.frecce = m; aggiornaCambi(); } }, t)) : [];
  const banner = h('div', { class: 'selezione no-stampa', 'aria-live': 'polite' });
  const barraFiltri = cambiamenti ? (cambi.voci.length
    ? h('div', { class: 'barra-strumenti barra-filtri no-stampa' }, h('span', { class: 'etichetta-filtro' }, 'Mostra:'), chip,
      segFrecce.length ? h('span', { class: 'frecce-modo' }, h('span', { class: 'etichetta-filtro' }, 'Frecce:'), h('span', { class: 'gruppo', role: 'group', 'aria-label': 'Quali frecce disegnare' }, segFrecce)) : null)
    : h('div', { class: 'vuoto-sottile no-stampa' }, 'Nessun cambiamento in questa settimana: nessuna assenza con incarichi da coprire e nessuna modifica alla settimana tipo nel periodo scelto.')) : null;

  if (!stato.operatori.length) {
    aggiungi(el, cartaBenvenuto(), barra);
    return;
  }
  const tab = h('table', { id: 'tabella-griglia', class: `dati griglia${cambiamenti ? ' con-cambi' : ''}`, role: 'grid', 'aria-label': `Griglia settimana tipo ${settimanaGriglia}` },
    h('caption', { class: 'solo-stampa' }, cambiamenti ? `Settimana dal ${fmt(lun)} al ${fmt(piu(lun, 4))} (settimana tipo ${settimanaGriglia}) con i cambiamenti` : `Settimana tipo ${settimanaGriglia}${lunVisto ? ` · ${settimanaGriglia === corrente ? 'questa settimana' : 'prossima volta'}: ${intervalloBreve(lunVisto)}` : ''}`),
    h('thead', null,
      h('tr', null, h('th', { rowspan: 2, scope: 'col' }, 'Operatore'),
        GIORNI.map((g, i) => h('th', { colspan: 2, scope: 'colgroup', class: [evidenziaOggi && i === giornoOggi ? 'oggi' : '', lunVisto && chiuso(piu(lunVisto, i)) ? 'chiuso-giorno' : ''].filter(Boolean).join(' '), title: lunVisto && chiuso(piu(lunVisto, i)) ? `Ufficio chiuso: ${chiuso(piu(lunVisto, i))}` : null },
          evidenziaOggi && i === giornoOggi ? `${g} (oggi)` : g, lunVisto ? h('span', { class: 'data-giorno' }, dataBreve(piu(lunVisto, i))) : null)),
        h('th', { rowspan: 2, scope: 'col', class: 'num' }, 'Verde ore')),
      h('tr', null, GIORNI.flatMap((_, i) => ['M', 'P'].map((f) => h('th', { scope: 'col', class: evidenziaOggi && i === giornoOggi ? 'oggi' : '' }, f))))),
    h('tbody', null, stato.operatori.map((o, r) => {
      const ore = (celle || []).filter((c) => c.operatore_id === o.id && (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO')).reduce((s, c) => s + c.ore, 0);
      return h('tr', null, h('th', { scope: 'row' }, o.nome),
        GIORNI.flatMap((_, g) => ['M', 'P'].map((f, k) => {
          const chiave = `${o.id}|${g}|${f}`;
          const c = mappa.get(chiave);
          const assente = assenti.has(chiave);
          const segni = cambi.segni.get(chiave) || [];
          const td = h('td', {
            class: ['cella', c ? c.tipo.replace(' ', '-') : 'vuota', evidenziaOggi && g === giornoOggi ? 'oggi' : '', assente ? 'assente' : '', cambi.cambiate.has(chiave) ? 'cambiata' : '', problemaCella(o, c, chiave).length ? 'vincolo' : ''].filter(Boolean).join(' '),
            role: 'gridcell', tabindex: '-1', 'data-k': chiave, 'data-r': r, 'data-c': g * 2 + k, draggable: c ? 'true' : null,
            'aria-label': `${o.nome}, ${GIORNI[g]} ${fasciaEstesa(f)}: ${testoCella(c)}${assente ? ', assente' : ''}${segni.map((s) => `, ${s.titolo ?? s.testo}`).join('')}`,
            title: [c ? testoCella(c) : '', ...problemaCella(o, c, chiave).map((x) => `⚠ ${x}`), cambi.cambiate.get(chiave) ?? ''].filter(Boolean).join('\n') || null,
            onclick: () => menuCella(td, o, g, f, c),
            ondragstart: (e) => { trascinata = c; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', testoCella(c)); },
            ondragend: () => { trascinata = null; },
            ondragover: (e) => { if (trascinata) { e.preventDefault(); td.classList.add('sopra'); } },
            ondragleave: () => td.classList.remove('sopra'),
            ondrop: (e) => {
              e.preventDefault(); td.classList.remove('sopra');
              const src = trascinata; trascinata = null;
              if (src && src !== c) salvaCella(o, g, f, c, { tipo: src.tipo, etichetta: src.etichetta, ore: src.ore });
            },
          },
          c ? h('span', { class: 'contenuto' }, h('span', { class: 'sigla', 'aria-hidden': 'true' }, SIGLE[c.tipo] ?? c.tipo), c.etichetta && c.etichetta !== c.tipo ? ` ${c.etichetta}` : '', c.ore ? h('span', { class: 'ore' }, ` ${c.ore}h`) : null) : '',
          segni.map((s) => h('button', { type: 'button', class: `pill ${s.cat}`, 'data-voce': s.voce, 'data-cat': s.cat, title: s.titolo ?? s.testo, 'aria-pressed': 'false',
            onclick: (e) => { e.stopPropagation(); scegli(s.voce); },
            onmouseenter: () => anteprima(s.voce), onmouseleave: () => anteprima(null),
            onfocus: () => anteprima(s.voce), onblur: () => anteprima(null) }, s.testo)));
          td.dati = { o, g, f, c };
          return td;
        })),
        h('td', { class: `num${ore > stato.imp.tetto_ore_verde ? ' oltre' : ''}`, title: ore > stato.imp.tetto_ore_verde ? 'Oltre il tetto' : '' }, ore));
    })));
  if (avvisiQui.length) tab.caption.append(h('span', { class: 'avvisi-stampa' }, `Attenzione: ${virgola(avvisiQui.map((a) => a.replace(`Settimana ${settimanaGriglia}: `, '')).join('; '))}`));
  // tastiera: frecce per muoversi, Invio per modificare, Canc per svuotare
  tab.addEventListener('keydown', (e) => {
    const td = e.target.closest?.('td.cella');
    if (!td || e.target.closest('.pill')) return;
    const r = Number(td.dataset.r), c = Number(td.dataset.c);
    const vai = { ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1], Home: [r, 0], End: [r, 9] }[e.key];
    if (vai) {
      const dest = tab.querySelector(`td.cella[data-r="${vai[0]}"][data-c="${vai[1]}"]`);
      if (dest) { e.preventDefault(); td.tabIndex = -1; dest.tabIndex = 0; dest.focus(); }
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault(); menuCella(td, td.dati.o, td.dati.g, td.dati.f, td.dati.c);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && td.dati.c) {
      e.preventDefault(); salvaCella(td.dati.o, td.dati.g, td.dati.f, td.dati.c, null);
    }
  });
  const primaCella = tab.querySelector('td.cella');
  if (primaCella) primaCella.tabIndex = 0;
  const contenitore = h('div', { class: 'contenitore-griglia' }, tab);

  // elenco in parole sotto la griglia: ogni riga si può scegliere, come i segni nelle celle
  const voceLista = (v) => h('li', null, h('button', { type: 'button', class: `voce-lista ${v.cat}`, 'data-voce': v.id, 'data-cat': v.cat, 'aria-pressed': 'false',
    onclick: () => {
      scegli(v.id);
      if (stato.voceScelta === v.id) tab.querySelector(`td[data-k="${v.celle[0]}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } },
  h('span', { class: `pallino ${v.cat}` }), h('span', { class: 'quando-voce' }, v.data ? fasciaEstesa(v.fascia) : `${GIORNI[v.giorno]} ${fasciaEstesa(v.fascia)}`), h('span', { class: 'testo-voce' }, v.testo)));
  const perGiorno = new Map();
  for (const v of cambi.voci.filter((x) => x.cat !== 'modifica').sort((a, b) => a.data.localeCompare(b.data) || a.fascia.localeCompare(b.fascia))) {
    if (!perGiorno.has(v.data)) perGiorno.set(v.data, []);
    perGiorno.get(v.data).push(v);
  }
  const vociModifiche = cambi.voci.filter((x) => x.cat === 'modifica');
  const elenco = cambiamenti && cambi.voci.length ? h('div', { class: 'elenco-cambi' },
    perGiorno.size ? h('h3', null, `Assenze e sostituzioni · settimana ${fmt(lun)} – ${fmt(piu(lun, 4))}`) : null,
    [...perGiorno].map(([data, lista]) => h('div', { class: 'giorno-cambi' }, h('h4', null, `${dataLunga(data)}${data === oggi() ? ' (oggi)' : ''}`), h('ul', null, lista.map(voceLista)))),
    vociModifiche.length ? [h('h3', null, `Modifiche alla settimana tipo ${settimanaGriglia} · ${PERIODI_MODIFICHE[periodo]}`), h('ul', null, vociModifiche.map(voceLista))] : null) : null;

  // quando scelgo un cambiamento evidenzio le sue celle e (se voglio) disegno solo le sue frecce
  function scegli(id) {
    stato.voceScelta = stato.voceScelta === id ? null : id;
    anteprimaId = null;
    aggiornaCambi();
  }
  function anteprima(id) {
    if (anteprimaId === id) return;
    anteprimaId = id;
    aggiornaCambi();
  }
  function aggiornaCambi() {
    if (!cambiamenti) return;
    const attiva = (v) => catAttiva(v.cat);
    const sel = cambi.voci.find((v) => v.id === stato.voceScelta && attiva(v)) ?? null;
    if (stato.voceScelta && !sel) stato.voceScelta = null;
    const evid = sel ?? cambi.voci.find((v) => v.id === anteprimaId && attiva(v)) ?? null;
    for (const p of tab.querySelectorAll('.pill')) {
      p.hidden = !catAttiva(p.dataset.cat);
      p.classList.toggle('scelto', sel?.id === p.dataset.voce);
      p.setAttribute('aria-pressed', String(sel?.id === p.dataset.voce));
    }
    tab.classList.toggle('con-selezione', Boolean(evid));
    for (const td of tab.querySelectorAll('td.cella')) td.classList.toggle('evid', Boolean(evid) && evid.celle.includes(td.dataset.k));
    for (const b of el.querySelectorAll('.voce-lista')) {
      b.classList.toggle('scelta', sel?.id === b.dataset.voce);
      b.setAttribute('aria-pressed', String(sel?.id === b.dataset.voce));
      b.parentElement.hidden = !catAttiva(b.dataset.cat);
    }
    for (const b of chip) b.setAttribute('aria-pressed', String(catAttiva(b.dataset.cat)));
    for (const b of segFrecce) b.setAttribute('aria-pressed', String(modoFrecce() === b.dataset.modo));
    banner.className = `selezione no-stampa${sel ? ' attiva' : ''}`;
    banner.replaceChildren(...(sel
      ? [h('span', { class: `pallino ${sel.cat}` }), h('span', { class: 'testo-sel' }, `${sel.data ? `${dataLunga(sel.data)}, ` : `${GIORNI[sel.giorno]}, `}${fasciaEstesa(sel.fascia)} — ${sel.testo}`),
        sel.cat === 'attesa' ? h('button', { class: 'primario', onclick: () => { stato.dataProposte = sel.data; apri('proposte'); } }, 'Decidi →') : null,
        h('button', { onclick: () => scegli(sel.id), 'aria-label': 'Togli la selezione' }, '✕ Chiudi')]
      : [h('span', { class: 'muto' }, cambi.voci.length ? 'Clicca un segno colorato nella griglia, o una riga dell\'elenco in basso, per vedere solo quel cambiamento.' : '')]).filter(Boolean));
    const modo = modoFrecce();
    frecceOra = modo === 'nessuna' ? [] : modo === 'tutte'
      ? cambi.voci.filter(attiva).flatMap((v) => v.frecce.map((f) => ({ ...f, voce: v.id })))
      : (evid ? evid.frecce.map((f) => ({ ...f, voce: evid.id })) : []);
    sceltaOra = evid?.id ?? null;
    disegnaFrecce(contenitore, frecceOra, sceltaOra);
  }
  // le frecce si ridisegnano se la tabella cambia dimensione
  if (cambiamenti && cambi.frecceTot) {
    const os = new ResizeObserver(() => requestAnimationFrame(() => {
      if (!contenitore.isConnected) { os.disconnect(); return; }
      disegnaFrecce(contenitore, frecceOra, sceltaOra);
    }));
    os.observe(tab);
  }

  aggiungi(el, h('h2', null, 'Griglia settimana tipo'), (celle || []).length ? null : cartaBenvenuto(), barra, bannerModello, strisciaVincoli, notaCiclo, barraCambi, barraFiltri,
    h('div', { class: 'legenda' },
      Object.entries({ VERDE: 'numero verde', 'VERDE-ROSSO': 'verde + linea rossa', RECEPTION: 'reception', SPORTELLO: 'sportello', ALTRO: 'altro' })
        .map(([t, d]) => h('span', { class: `voce-legenda ${t}` }, h('b', null, SIGLE[t.replace('-', ' ')]), ` ${d}`)),
      h('span', { class: 'aiuto no-stampa' }, 'Clic o Invio su una cella per modificarla · trascina per copiare un incarico · frecce per spostarti · Canc per svuotare · Ctrl+Z per annullare')),
    cambiamenti && cambi.voci.length ? banner : null, contenitore, elenco);
  aggiornaCambi();
}

// "Mostra cambiamenti": ogni cambiamento è una voce con le sue celle, le sue frecce e una frase
const cosaTxt = (x) => `${nomeIncarico(x)}${x.ore ? ` ${numIt(x.ore)} h` : ''}`;
function leggiCambiamenti(sett, modifiche) {
  const voci = [], segni = new Map(), cambiate = new Map();
  const segna = (k, v, s) => { if (!segni.has(k)) segni.set(k, []); segni.get(k).push({ voce: v.id, cat: v.cat, ...s }); };
  const chiave = (m) => `${m.operatore_id}|${m.giorno}|${m.fascia}`;
  const parte = (s, etichetta) => (s.tipo === 'VERDE' ? `V ${numIt(s.ore)}h` : s.tipo === 'ROSSO' ? 'R' : breve({ tipo: s.tipo, etichetta }));

  // decisioni sulle assenze: freccia da chi è assente a chi lo sostituisce
  for (const c of sett?.decise || []) {
    const g = giornoDi(c.data);
    const kA = `${c.operatore_assente_id}|${g}|${c.fascia}`;
    if (c.esito === 'scoperto') {
      const v = { id: `c${c.id}`, cat: 'scoperto', giorno: g, data: c.data, fascia: c.fascia, celle: [kA], frecce: [], testo: `${c.assente} assente, ${cosaTxt(c)}: lasciato scoperto` };
      voci.push(v); segna(kA, v, { testo: '✕ scoperto', titolo: v.testo });
      continue;
    }
    // un sostituto può avere più parti (verde e linea rossa): le unisco
    const per = new Map();
    for (const s of c.sostituti) {
      const x = per.get(s.operatore_id) ?? { id: s.operatore_id, nome: s.nome, parti: [] };
      x.parti.push(parte(s, c.etichetta));
      per.set(s.operatore_id, x);
    }
    const sost = [...per.values()];
    const chi = sost.map((s) => `${s.nome} (${s.parti.join(' + ')})`).join(', ');
    const v = { id: `c${c.id}`, cat: 'sost', giorno: g, data: c.data, fascia: c.fascia, celle: [kA], frecce: [], testo: `${c.assente} assente, ${cosaTxt(c)} → ${chi}` };
    segna(kA, v, { testo: sost.length === 1 ? `→ ${sost[0].nome}` : `→ ${sost.length} persone`, titolo: `Sostituito da: ${chi}` });
    for (const s of sost) {
      const kB = `${s.id}|${g}|${c.fascia}`;
      v.celle.push(kB);
      segna(kB, v, { testo: `← ${s.parti.join(' + ')}`, titolo: `Sostituisce ${c.assente}: ${s.parti.join(' + ')}` });
      if (kB !== kA) v.frecce.push({ da: kA, a: kB, tipo: 'sost' });
    }
    voci.push(v);
  }
  for (const x of sett?.da_decidere || []) {
    const g = giornoDi(x.data), k = `${x.operatore_assente_id}|${g}|${x.fascia}`;
    const v = { id: `d${x.data}|${k}`, cat: 'attesa', giorno: g, data: x.data, fascia: x.fascia, celle: [k], frecce: [], testo: `${x.assente} assente, ${cosaTxt(x)}: da decidere` };
    voci.push(v); segna(k, v, { testo: '⚠ da decidere', titolo: v.testo });
  }

  // modifiche alla settimana tipo: lo stesso incarico tolto a uno e dato a un altro nella stessa fascia è uno spostamento
  const uguale = (a, b) => Boolean(a && b && a.tipo === b.tipo && a.etichetta === b.etichetta && a.ore === b.ore);
  const lista = (modifiche || []).map((m) => ({ ...m }));
  const dati = lista.filter((m) => m.dopo && !uguale(m.prima, m.dopo));
  for (const t of lista.filter((m) => m.prima && !uguale(m.prima, m.dopo))) {
    const d = dati.find((x) => !x.da && x.giorno === t.giorno && x.fascia === t.fascia && x.operatore_id !== t.operatore_id && uguale(x.dopo, t.prima));
    if (!d) continue;
    d.da = t.operatore_id; t.a = d.operatore_id; t.dest = d;
  }
  const origini = { modifica: 'modifica a mano', importazione: 'importazione Excel', rotazione: 'rotazione' };
  for (const m of lista) {
    if (m.da) continue; // uno spostamento lo racconto una volta sola, da chi lascia l'incarico
    const k = chiave(m);
    const info = `${new Date(m.ts).toLocaleDateString('it-IT')}${m.chi ? `, ${m.chi}` : ''}, ${origini[m.origine] ?? m.origine}`;
    const titolo = `Prima: ${m.prima ? cosaTxt(m.prima) : 'vuota'} → ora: ${m.dopo ? cosaTxt(m.dopo) : 'vuota'} (${info})`;
    const cosa = m.a ? `${cosaTxt(m.prima)} spostato da ${nomeOp(m.operatore_id)} a ${nomeOp(m.a)}` : `${nomeOp(m.operatore_id)}: ${m.prima ? cosaTxt(m.prima) : 'vuota'} → ${m.dopo ? cosaTxt(m.dopo) : 'vuota'}`;
    const v = { id: `m${m.ts}|${k}`, cat: 'modifica', giorno: m.giorno, fascia: m.fascia, celle: [k], frecce: [], testo: `${cosa} (${info})` };
    cambiate.set(k, titolo);
    if (m.prima && !m.dopo) segna(k, v, { testo: m.a ? `→ ${nomeOp(m.a)}` : '✕ tolto', titolo });
    else if (!m.prima) segna(k, v, { testo: '＋ nuovo', titolo });
    else segna(k, v, { testo: `↻ era ${breve(m.prima)}${m.a ? ` → ${nomeOp(m.a)}` : ''}`, titolo });
    if (m.dest) {
      const kB = chiave(m.dest);
      v.celle.push(kB); v.frecce.push({ da: k, a: kB, tipo: 'sposta' });
      cambiate.set(kB, titolo);
      segna(kB, v, { testo: `← da ${nomeOp(m.operatore_id)}`, titolo });
    }
    voci.push(v);
  }
  return { voci, segni, cambiate, frecceTot: voci.reduce((n, v) => n + v.frecce.length, 0) };
}

// frecce SVG sopra la griglia: un arco nella colonna del giorno, dalla cella di partenza a quella di arrivo
function disegnaFrecce(cont, frecce, scelta = null) {
  cont.querySelector('svg.frecce')?.remove();
  if (!frecce.length) return;
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attr) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attr)) e.setAttribute(k, v); return e; };
  const svg = el('svg', { class: 'frecce', 'aria-hidden': 'true', width: cont.scrollWidth, height: cont.scrollHeight });
  const defs = el('defs', {});
  for (const t of ['sost', 'sposta']) {
    const m = el('marker', { id: `punta-${t}`, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto' });
    m.append(el('path', { d: 'M0,0 L10,5 L0,10 z', class: `punta ${t}` }));
    defs.append(m);
  }
  svg.append(defs);
  const base = cont.getBoundingClientRect();
  const perColonna = new Map();
  for (const f of frecce) {
    const a = cont.querySelector(`td[data-k="${f.da}"]`), b = cont.querySelector(`td[data-k="${f.a}"]`);
    if (!a || !b) continue;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const n = perColonna.get(a.dataset.c) ?? 0;
    perColonna.set(a.dataset.c, n + 1);
    const x = ra.right - base.left + cont.scrollLeft - 7 - (n % 4) * 5;
    const y1 = ra.top - base.top + cont.scrollTop + ra.height / 2;
    const y2 = rb.top - base.top + cont.scrollTop + rb.height / 2;
    const curva = Math.min(34, 12 + Math.abs(y2 - y1) / 8);
    svg.append(el('path', { class: `linea ${f.tipo}${scelta && f.voce !== scelta ? ' sfumata' : ''}`, d: `M ${x} ${y1} C ${x - curva} ${y1}, ${x - curva} ${y2}, ${x} ${y2}`, 'marker-end': `url(#punta-${f.tipo})` }));
  }
  cont.append(svg);
}

// piccolo menu accanto alla cella; finestra modale per tenere il focus dentro
function menuCella(td, o, giorno, fascia, c) {
  const tipo = h('select', { id: 'mc-tipo' }, h('option', { value: '' }, '— vuota —'), TIPI.map((t) => h('option', { value: t, selected: c?.tipo === t }, `${SIGLE[t]} · ${t}`)));
  const eti = h('input', { id: 'mc-eti', value: c?.etichetta && c.etichetta !== c.tipo ? c.etichetta : '', maxlength: 60 });
  const ore = h('input', { id: 'mc-ore', type: 'number', step: '0.5', min: '0', value: c?.ore ?? 0 });
  // il dettaglio serve a sportello, reception (per esempio "2") e altro; per il verde non c'è niente da scrivere
  const SUGGERIMENTI = { SPORTELLO: 'es. Codroipo', RECEPTION: 'facoltativo, es. 2', ALTRO: 'es. Formazione' };
  let scrittoDaMe = false;
  eti.addEventListener('input', () => { scrittoDaMe = true; });
  const aggiorna = () => {
    ore.disabled = !tipo.value.startsWith('VERDE');
    eti.disabled = !tipo.value || tipo.value.startsWith('VERDE');
    eti.placeholder = SUGGERIMENTI[tipo.value] ?? 'non serve per questo incarico';
  };
  // cambiando tipo la scritta del tipo di prima non vale più (resta solo quella che ho appena scritto io)
  tipo.addEventListener('change', () => { if (!scrittoDaMe) eti.value = ''; aggiorna(); });
  aggiorna();
  const d = h('dialog', { class: 'popover', 'aria-label': `Modifica ${o.nome}, ${GIORNI[giorno]} ${fasciaEstesa(fascia)}` },
    h('form', { onsubmit: (ev) => {
      ev.preventDefault(); d.close();
      salvaCella(o, giorno, fascia, c, tipo.value ? { tipo: tipo.value, etichetta: eti.disabled ? tipo.value : (eti.value.trim() || tipo.value), ore: ore.disabled ? 0 : Number(ore.value) } : null);
    } },
    h('div', { class: 'testa-pop' }, `${o.nome} · ${GIORNI[giorno]} ${fasciaEstesa(fascia)}`),
    h('label', { for: 'mc-tipo' }, 'Incarico'), tipo,
    h('label', { for: 'mc-eti' }, 'Dettaglio (comune, reception...)'), eti,
    h('label', { for: 'mc-ore' }, 'Ore di verde'), ore,
    h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Salva'),
      c ? h('button', { type: 'button', onclick: () => { d.close(); salvaCella(o, giorno, fascia, c, null); } }, 'Svuota') : null,
      h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  d.addEventListener('click', (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
  d.addEventListener('close', () => { d.remove(); if (td.isConnected) td.focus(); });
  mostraModale(d);
  const r = td.getBoundingClientRect();
  const x = Math.max(8, Math.min(r.left, innerWidth - d.offsetWidth - 8));
  let y = r.bottom + 4;
  if (y + d.offsetHeight > innerHeight - 8) y = Math.max(8, r.top - d.offsetHeight - 4);
  d.style.left = `${x}px`; d.style.top = `${y}px`;
  tipo.focus();
}

async function esportaExcel() {
  const blob = await prova(() => api('GET', '/api/esporta.xlsx'));
  if (!blob) return;
  const a = h('a', { href: URL.createObjectURL(blob), download: 'settimane-tipo.xlsx' });
  document.body.append(a); a.click(); a.remove();
  messaggio('File «settimane-tipo.xlsx» scaricato: lo trovi nella cartella dei download del browser', false, 6000);
}
// file Excel già nel formato giusto, da riempire (i fogli si chiamano «SETT. TIPO 1, 2, 3» e le righe «OPERATORE 1..15»)
async function scaricaModello() {
  const blob = await prova(() => api('GET', '/api/modello.xlsx'));
  if (!blob) return;
  const a = h('a', { href: URL.createObjectURL(blob), download: 'modello-settimane-tipo.xlsx' });
  document.body.append(a); a.click(); a.remove();
  messaggio('File «modello-settimane-tipo.xlsx» scaricato: lo trovi nella cartella dei download del browser', false, 6000);
}
async function importaExcel(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  if (!(await conferma('L\'importazione sostituisce le settimane tipo presenti nel file e crea gli operatori che mancano. Continuare?'))) { ev.target.value = ''; return; }
  let r;
  try { r = await api('POST', '/api/importa', await file.arrayBuffer(), true); } catch (e) {
    if (e.codice === 'NON_AUTENTICATO') return;
    // il messaggio è lungo e spiega cosa deve avere il file: lo mostro in una finestra, con il modello da scaricare
    const d = dialogo('Non riesco a importare questo file',
      h('p', null, e.message),
      h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => { d.close(); scaricaModello(); } }, 'Scarica il modello Excel'), h('button', { onclick: () => d.close() }, 'Chiudi')));
    ev.target.value = '';
    return;
  }
  messaggio(`Importate ${r.celle} celle${r.operatori_creati?.length ? ` e creati ${r.operatori_creati.length} operatori` : ''}`);
  await vistaAdmin();
  mostraDifferenze(r);
}
function mostraDifferenze(r) {
  const agg = r.differenze.filter((x) => x.tipo === 'aggiunta').length, mod = r.differenze.filter((x) => x.tipo === 'modificata').length, rim = r.differenze.filter((x) => x.tipo === 'rimossa').length;
  const etichetta = { aggiunta: ['ok', 'nuova'], modificata: ['attesa', 'modificata'], rimossa: ['no', 'rimossa'] };
  const d = dialogo(`Importazione completata (settimane ${r.settimane.join(', ')})`,
    h('div', { class: 'riga' },
      h('span', { class: 'contatore' }, h('b', null, r.celle), ' celle lette'),
      h('span', { class: 'contatore' }, h('b', null, agg), ' nuove'),
      h('span', { class: 'contatore' }, h('b', null, mod), ' modificate'),
      h('span', { class: 'contatore' }, h('b', null, rim), ' rimosse')),
    r.differenze.length
      ? h('div', { class: 'scorri' }, tabella(['Sett.', 'Operatore', 'Giorno', 'Fascia', 'Prima', 'Dopo', 'Esito'],
        r.differenze.map((x) => h('tr', null, h('td', null, x.settimana), h('td', null, nomeOp(x.operatore_id)), h('td', null, GIORNI[x.giorno]), h('td', null, x.fascia),
          h('td', null, x.prima || '—'), h('td', null, x.dopo || '—'), h('td', null, h('span', { class: `badge ${etichetta[x.tipo][0]}` }, etichetta[x.tipo][1]))))))
      : h('p', null, 'Il file è identico alla tabella già presente: nessuna differenza.'),
    r.operatori_creati?.length ? h('div', { class: 'esito ok' }, h('b', null, `Creati ${r.operatori_creati.length} operatori nuovi`), `: ${r.operatori_creati.slice(0, 6).join(', ')}${r.operatori_creati.length > 6 ? '…' : ''}. Puoi cambiare nomi e codici in «Operatori e inviti».`) : null,
    r.avvisi.length ? h('div', { class: 'avviso' }, h('strong', null, 'Avvisi'), ...r.avvisi.map((a) => h('div', null, a))) : null,
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Chiudi')));
}

function salvaPng(tab) {
  const righe = [...tab.rows].map((r) => [...r.cells].map((c) => c.textContent));
  const L = 120, A = 26;
  const cv = document.createElement('canvas');
  cv.width = Math.max(...righe.map((r) => r.length)) * L; cv.height = righe.length * A;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.font = '12px sans-serif'; g.strokeStyle = '#999'; g.fillStyle = '#000';
  righe.forEach((r, y) => r.forEach((t, x) => { g.strokeRect(x * L, y * A, L, A); g.fillText(t.slice(0, 20), x * L + 4, y * A + 17); }));
  cv.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `settimana-tipo-${settimanaGriglia}.png` }); document.body.append(a); a.click(); a.remove(); });
}

// richieste di assenza (parte della coordinatrice)
const QUANDO_BREVE = { GIORNO: 'Giorno intero', M: 'Mattina', P: 'Pomeriggio' };
// "Mario Rossi" -> "MR"; "Operatore 10" -> "O10" (prima era "O1", uguale a "Operatore 1")
const iniziali = (nome) => {
  const parole = nome.trim().split(/\s+/);
  if (parole.length > 1 && /^\d+$/.test(parole[parole.length - 1])) return `${parole[0][0]?.toUpperCase() ?? ''}${parole[parole.length - 1]}`.slice(0, 3);
  return parole.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
};
const coloreAvatar = (nome) => [...nome].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 8, 7);
const avatar = (nome) => h('span', { class: `avatar av${coloreAvatar(nome)}`, 'aria-hidden': 'true' }, iniziali(nome));

// i giorni chiesti insieme da una persona sono un'unica richiesta
function raggruppaRichieste(lista) {
  const gruppi = new Map();
  for (const r of lista) {
    const k = `${r.operatore_id}|${r.gruppo ?? `solo${r.id}`}`;
    if (!gruppi.has(k)) gruppi.set(k, { chiave: k, operatore_id: r.operatore_id, nome: r.nome, motivo: r.motivo, creato_il: r.creato_il, righe: [] });
    const g = gruppi.get(k);
    g.righe.push(r);
    g.creato_il = Math.min(g.creato_il, r.creato_il);
  }
  return [...gruppi.values()].sort((a, b) => a.righe[0].data.localeCompare(b.righe[0].data) || a.creato_il - b.creato_il);
}
// "da lunedì 14 a mercoledì 16 dicembre · 3 giorni, tutto il giorno": i giorni lavorativi di fila diventano un periodo
function descriviGiorni(righe) {
  const periodi = [];
  for (const r of [...righe].sort((a, b) => a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo))) {
    const p = periodi.find((x) => x.tipo === r.tipo && giornoDopo(x.al) === r.data);
    if (p) { p.al = r.data; p.n += 1; } else periodi.push({ dal: r.data, al: r.data, tipo: r.tipo, n: 1 });
  }
  return periodi.map((p) => `${p.n === 1 ? dataFrase(p.dal) : `da ${dataFrase(p.dal)} a ${dataFrase(p.al)}`} · ${p.n > 1 ? `${p.n} giorni, ` : ''}${descrAssenza(p.tipo)}`);
}
const contaGiorni = (righe) => new Set(righe.map((r) => r.data)).size;

// finestra con una nota scritta (motivazione o motivo del rifiuto): dà { testo } oppure null se annullo
function chiediNota({ titolo, testo, etichetta, obbligatoria = false, ok, pericolo = false }) {
  return new Promise((risolvi) => {
    const area = h('textarea', { rows: 3, maxlength: 300, 'aria-label': etichetta });
    const errore = h('div', { class: 'errore-campo', role: 'alert' });
    const d = h('dialog', { class: 'dialogo-nota' }, h('form', { method: 'dialog', onsubmit: (ev) => {
      ev.preventDefault();
      const t = area.value.trim();
      if (obbligatoria && t.length < 5) { errore.textContent = 'Scrivi almeno 5 caratteri'; area.focus(); return; }
      risolvi({ testo: t }); d.close();
    } },
    h('h3', null, titolo), testo ? h('p', null, testo) : null,
    h('label', null, etichetta), area, errore,
    h('div', { class: 'riga' }, h('button', { class: pericolo ? 'pericolo' : 'primario' }, ok), h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
    d.addEventListener('close', () => { risolvi(null); d.remove(); });
    mostraModale(d); area.focus();
  });
}

// annullamenti e ritiri degli operatori che la coordinatrice deve ancora vedere: più giorni annullati insieme sono un avviso solo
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
// riquadro "l'operatore ha annullato": date, motivo e sostituzioni già decise che sono state tolte (da dire a chi le aveva)
function boxAnnulli() {
  const gruppi = raggruppaAnnulli(stato.annulli || []);
  if (!gruppi.length) return null;
  const tolteTxt = (t) => {
    const chi = t.esito === 'scoperto' ? 'era stato lasciato scoperto' : t.sostituti.map((s) => `${s.nome}${s.tipo === 'VERDE' ? ` (${numIt(s.ore)} h)` : ''}`).join(', ');
    return `${dataFrase(t.data)}, ${fasciaEstesa(t.fascia)}: ${nomeIncarico(t)} → ${chi}`;
  };
  return h('div', { class: 'allerta annullo', role: 'status' },
    h('div', { class: 'testa-allerta' },
      h('strong', null, `${gruppi.length} ${gruppi.length === 1 ? 'operatore ha annullato' : 'operatori hanno annullato'} un'assenza o una richiesta`),
      gruppi.length > 1 ? h('button', { onclick: () => vistoAnnulli(gruppi.flatMap((g) => g.ids)) }, 'Ho visto tutto') : null),
    gruppi.map((g) => h('div', { class: 'voce-annullo' },
      h('div', { class: 'testo-annullo' },
        h('div', null, h('b', null, g.nome), g.stato_prima === 'approvata' ? ' ha annullato l\'assenza già approvata' : ' ha ritirato la richiesta di assenza', ' · ', descriviGiorni(g.righe).join(' + '),
          h('span', { class: 'muto' }, `${g.motivo ? ` · motivo: ${g.motivo}` : ''} · ${quandoTs(g.ts)}`)),
        g.tolte.length ? h('div', { class: 'tolte' }, h('b', null, 'Sostituzioni tolte: avvisa chi doveva sostituire'),
          h('ul', null, g.tolte.map((t) => h('li', null, tolteTxt(t))))) : null),
      h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => vistoAnnulli(g.ids) }, 'Ho visto'),
        g.tolte.length ? h('button', { onclick: () => { stato.dataProposte = g.tolte[0].data; apri('proposte'); } }, 'Apri le proposte') : null))));
}

function disegnaMenu() {
  const nRichieste = raggruppaRichieste(stato.richieste || []).length + raggruppaAnnulli(stato.annulli || []).length;
  const conta = { proposte: [(stato.avvisi || []).length, 'Assenze con incarichi scoperti'], richieste: [nRichieste, 'Richieste di assenza da approvare e annullamenti da vedere'] };
  $('#menu').replaceChildren(...SEZIONI.map(([k, t], i) => h('button', { class: k === sezione ? 'attivo' : '', 'aria-current': k === sezione ? 'page' : null, onclick: () => apri(k) }, t,
    conta[k]?.[0] ? h('span', { class: 'conta', title: conta[k][1], 'aria-label': `${conta[k][0]} ${conta[k][1]}` }, conta[k][0]) : h('kbd', null, `Alt+${i + 1}`))));
}

// avviso in cima a ogni schermata: richieste che aspettano una decisione, con il motivo
function disegnaBannerRichieste() {
  const gruppi = raggruppaRichieste(stato.richieste || []);
  const nAvvisi = gruppi.length + raggruppaAnnulli(stato.annulli || []).length;
  document.title = nAvvisi ? `(${nAvvisi}) Turni ufficio` : 'Turni ufficio';
  const box = $('#banner-richieste');
  if (!box) return;
  const nodi = [];
  // il server controlla ogni tanto se il registro è stato alterato: deve vedersi in ogni schermata
  if (stato.io?.registro_ok === false) {
    nodi.push(h('div', { class: 'allerta rossa', role: 'alert' }, h('div', null, h('strong', null, 'Attenzione: il registro delle modifiche risulta alterato.'),
      ' Potrebbe essere stato manomesso o danneggiato: non fidarti dei dati finché non viene controllato. Avvisa chi gestisce il server (comando «npm run verifica-registro»).')));
  }
  // nella pagina delle richieste si vedono già per intero
  if (sezione !== 'richieste') {
    if (gruppi.length) {
      nodi.push(h('div', { class: 'allerta rossa richieste-attesa', role: 'status' },
        h('div', { class: 'testo-richieste' },
          h('strong', null, `${gruppi.length} ${gruppi.length === 1 ? 'richiesta di assenza aspetta' : 'richieste di assenza aspettano'} la tua approvazione`),
          gruppi.slice(0, 3).map((g) => h('div', { class: 'riga-richiesta' }, h('b', null, g.nome), ` · ${descriviGiorni(g.righe).join(' + ')} · `, h('span', { class: 'muto' }, `motivo: ${g.motivo || 'non indicato'}`))),
          gruppi.length > 3 ? h('div', { class: 'aiuto' }, `… e altre ${gruppi.length - 3}`) : null),
        h('button', { class: 'primario', onclick: () => apri('richieste') }, 'Vai alle richieste')));
    }
    const annulli = boxAnnulli();
    if (annulli) nodi.push(annulli);
  }
  box.replaceChildren(...nodi);
}

// ogni mezzo minuto guardo se ci sono novità per la coordinatrice (richieste, annullamenti) senza ricaricare
let timerRichieste = null;
function avviaControlloRichieste() {
  clearInterval(timerRichieste);
  timerRichieste = setInterval(controllaRichieste, 30000);
}
async function controllaRichieste() {
  if (!stato.csrf || stato.io?.ruolo !== 'admin' || !stato.io.mfa_ok) return;
  const [nuove, annulli, io] = await Promise.all([api('GET', '/api/richieste').catch(() => null), api('GET', '/api/avvisi').catch(() => null), api('GET', '/api/io').catch(() => null)]);
  if (!nuove || !annulli) return;
  if (io && stato.io) stato.io.registro_ok = io.registro_ok;
  const viste = new Set((stato.richieste || []).map((r) => r.id));
  const vistiAnnulli = new Set((stato.annulli || []).map((a) => a.id));
  const arrivate = nuove.filter((r) => !viste.has(r.id));
  const annullate = annulli.filter((a) => !vistiAnnulli.has(a.id));
  stato.richieste = nuove; stato.annulli = annulli;
  disegnaMenu(); disegnaBannerRichieste();
  if (!arrivate.length && !annullate.length) return;
  if (annullate.length) {
    const a = annullate[0];
    messaggio(`${a.nome} ha ${a.dettaglio.stato_prima === 'approvata' ? 'annullato l\'assenza' : 'ritirato la richiesta'} (${dataFrase(a.dettaglio.data)})`, false, 10000);
  } else {
    const g = raggruppaRichieste(arrivate)[0];
    messaggio(`Nuova richiesta di assenza: ${g.nome} (${g.motivo || 'senza motivo'})`, false, 10000);
  }
  if (sezione === 'richieste' && !document.querySelector('dialog[open]')) vistaAdmin();
}

function cartaRichiesta(g) {
  const giorni = contaGiorni(g.righe);
  const max = stato.imp.massimale_assenti;
  const oltre = g.righe.filter((r) => r.fasce.some((f) => f.oltre));
  const piuPieno = Math.max(0, ...g.righe.flatMap((r) => r.fasce.map((f) => f.assenti.length + 1)));
  const decidi = async (approva) => {
    let nota = '';
    if (approva && oltre.length) {
      const r = await chiediNota({ titolo: 'Approvare oltre il massimo di assenti?',
        testo: `Con questa assenza ci sarebbero più di ${max} ${max === 1 ? 'assente' : 'assenti'} nella stessa fascia. Per approvarla scrivi una motivazione: resta nel registro.`,
        etichetta: 'Motivazione (obbligatoria)', obbligatoria: true, ok: 'Approva comunque' });
      if (!r) return;
      nota = r.testo;
    } else if (!approva) {
      const r = await chiediNota({ titolo: `Rifiuti la richiesta di ${g.nome}?`, testo: 'Puoi spiegare il motivo: lo leggerà nella sua pagina.',
        etichetta: 'Motivo del rifiuto (facoltativo)', ok: 'Rifiuta la richiesta', pericolo: true });
      if (!r) return;
      nota = r.testo;
    }
    const x = await prova(() => api('POST', `/api/richieste/${g.righe[0].id}`, { approva, motivazione: nota, gruppo: true }));
    if (x) {
      messaggio(approva ? `Assenza approvata: ${g.nome}` : `Richiesta rifiutata: ${g.nome}`);
      const tolte = mostraDecisioniTolte(x.decisioni_tolte);
      const daCoprire = g.righe.filter((r) => r.incarichi.length);
      if (approva && !tolte) proponiDecisioni(daCoprire.reduce((t, r) => t + r.incarichi.length, 0), daCoprire[0]?.data);
      vistaAdmin();
    }
  };
  const conIncarichi = g.righe.filter((r) => r.incarichi.length);
  const incarichiTxt = (r) => r.incarichi.map((c) => `${nomeIncarico(c)}${c.ore ? ` ${numIt(c.ore)} h` : ''} (${fasciaEstesa(c.fascia)})`).join(', ');
  const impatto = oltre.length
    ? h('div', { class: 'impatto warn' }, h('b', null, `⚠ Supera il massimo di assenti (${max} per fascia)`),
      h('ul', null, oltre.slice(0, 4).map((r) => h('li', null, `${dataFrase(r.data)}: `, r.fasce.filter((f) => f.oltre).map((f) => `${fasciaEstesa(f.fascia)}, già ${f.assenti.length === 1 ? 'assente' : 'assenti'} ${f.assenti.join(', ') || '—'}`).join(' · '))),
        oltre.length > 4 ? h('li', null, `… e altri ${oltre.length - 4} giorni`) : null))
    : h('div', { class: 'impatto ok' }, `✓ Entro il massimo di assenti. Nel giorno più pieno ${piuPieno === 1 ? 'ci sarebbe 1 assente' : `ci sarebbero ${piuPieno} assenti`} su ${max}.`);
  return h('section', { class: `richiesta${oltre.length ? ' oltre' : ''}`, 'aria-label': `Richiesta di ${g.nome}` },
    h('header', { class: 'testa-richiesta' }, avatar(g.nome),
      h('div', { class: 'chi' }, h('div', null, h('b', null, g.nome), ` chiede ${giorni} ${giorni === 1 ? 'giorno' : 'giorni'} di assenza`),
        h('div', { class: 'aiuto' }, `Richiesta inviata il ${quandoTs(g.creato_il)}`)),
      oltre.length ? h('span', { class: 'badge no' }, 'oltre il massimo') : null),
    h('div', { class: 'quando-richiesta' }, descriviGiorni(g.righe).map((t) => h('div', null, t))),
    h('div', { class: 'motivo-richiesta' }, h('span', { class: 'etichetta-parte' }, 'Motivo scritto da chi chiede'), h('blockquote', null, g.motivo || 'Nessun motivo indicato')),
    impatto,
    conIncarichi.length
      ? h('details', { class: 'incarichi-richiesta' }, h('summary', null, `Incarichi da coprire se la approvi: ${conIncarichi.reduce((n, r) => n + r.incarichi.length, 0)}`),
        h('ul', null, conIncarichi.map((r) => h('li', null, `${dataFrase(r.data)}: ${incarichiTxt(r)}`))))
      : h('div', { class: 'aiuto' }, 'In quei giorni non ha incarichi da coprire.'),
    h('div', { class: 'azioni-richiesta' },
      h('button', { class: 'primario', onclick: () => decidi(true) }, giorni > 1 ? `Approva (${giorni} giorni)` : 'Approva'),
      h('button', { class: 'pericolo', onclick: () => decidi(false) }, 'Rifiuta')));
}

// chi era stato scelto come sostituto risulta assente: le decisioni sono state annullate e vanno rifatte
// dopo aver approvato o inserito un'assenza: se lascia incarichi da coprire propongo di decidere subito,
// così il percorso è uno solo: assenza -> incarichi scoperti -> proposte -> conferma
function proponiDecisioni(n, primo) {
  if (!n) return false;
  avvisoFlottante({ titolo: 'Assenza registrata',
    testo: `Lascia ${n} ${n === 1 ? 'incarico' : 'incarichi'} da coprire (il primo ${dataFrase(primo)}). Il programma propone già la migliore scelta per ognuno: devi solo controllare e confermare.`,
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
  const d = dialogo('Attenzione: sostituzioni annullate',
    h('p', null, frase),
    h('ul', null, tolte.map((t) => h('li', null, `${dataFrase(t.data)}, ${fasciaEstesa(t.fascia)}: ${nomeIncarico(t)}${t.assente ? ` (al posto di ${t.assente})` : ''}${t.sostituto ? `, sostituto ${t.sostituto}` : ''}`))),
    h('div', { class: 'riga' },
      perche === 'chiusura' ? null : h('button', { class: 'primario', onclick: () => { d.close(); stato.dataProposte = tolte[0].data; apri('proposte'); } }, 'Vai alle proposte'),
      h('button', { class: perche === 'chiusura' ? 'primario' : '', onclick: () => d.close() }, 'Chiudi')));
  return true;
}

// inserimento di un'assenza fatto dalla coordinatrice: vale subito (la approva lei stessa)
function formInserisciAssenza() {
  const max = stato.imp.massimale_assenti;
  const op = h('select', { id: 'ar-op' }, stato.operatori.map((o) => h('option', { value: o.id }, o.nome)));
  const dal = h('input', { type: 'date', id: 'ar-dal', value: oggi() });
  const al = h('input', { type: 'date', id: 'ar-al' });
  const tipo = h('select', { id: 'ar-tipo' }, Object.entries(QUANDO_BREVE).map(([k, t]) => h('option', { value: k }, t)));
  const motivo = h('input', { id: 'ar-motivo', maxlength: 150, autocomplete: 'off', placeholder: 'es. Ferie (niente motivi di salute)' });
  const inserisci = async () => {
    const fine = al.value && al.value >= dal.value ? al.value : dal.value;
    const giorni = [];
    if (isoValida(dal.value)) for (let d = dal.value; d <= fine && giorni.length < 80; d = piu(d, 1)) if (giornoDi(d) < 5 && !chiuso(d)) giorni.push(d);
    if (!giorni.length) { messaggio('Scegli almeno un giorno lavorativo', true); return; }
    const base = { operatore_id: Number(op.value), tipo: tipo.value, motivo: motivo.value.trim() };
    const esiti = { ok: [], gia: [], massimale: [], errori: [] };
    const tolte = []; // decisioni annullate perché la persona era stata scelta come sostituto
    for (const data of giorni) {
      try { const r = await api('POST', '/api/assenze', { ...base, data }); esiti.ok.push(data); tolte.push(...(r.decisioni_tolte || [])); } catch (e) {
        if (e.codice === 'MASSIMALE_RAGGIUNTO') esiti.massimale.push(data);
        else if (e.codice === 'DUPLICATA') esiti.gia.push(data);
        else esiti.errori.push(`${dataLunga(data)}: ${e.message}`);
      }
    }
    if (esiti.massimale.length) {
      const r = await chiediNota({ titolo: 'Massimo di assenti raggiunto',
        testo: `${esiti.massimale.map(dataFrase).join(', ')}: ci sono già ${max} ${max === 1 ? 'assente' : 'assenti'} nella stessa fascia. Vuoi inserire comunque l'assenza di ${op.selectedOptions[0].textContent}?`,
        etichetta: 'Motivazione (obbligatoria)', obbligatoria: true, ok: 'Inserisci comunque' });
      if (r) {
        for (const data of esiti.massimale) {
          try { const x = await api('POST', '/api/assenze', { ...base, data, autorizza_oltre_massimale: true, motivazione: r.testo }); esiti.ok.push(data); tolte.push(...(x.decisioni_tolte || [])); } catch (e) { esiti.errori.push(`${dataLunga(data)}: ${e.message}`); }
        }
      } else esiti.errori.push(...esiti.massimale.map((x) => `${dataLunga(x)}: non inserita (massimo di assenti raggiunto)`));
    }
    if (esiti.gia.length || esiti.errori.length) {
      const elenco = (l) => h('ul', null, l.map((x) => h('li', null, isoValida(x) ? dataLunga(x) : x)));
      const d = dialogo('Esito dell\'inserimento',
        esiti.ok.length ? h('div', { class: 'esito ok' }, h('b', null, `Inserite (${esiti.ok.length})`), elenco(esiti.ok)) : null,
        esiti.gia.length ? h('div', { class: 'esito' }, h('b', null, `Già presenti (${esiti.gia.length})`), elenco(esiti.gia)) : null,
        esiti.errori.length ? h('div', { class: 'esito err' }, h('b', null, `Non inserite (${esiti.errori.length})`), elenco(esiti.errori)) : null,
        h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Chiudi')));
    } else if (esiti.ok.length) messaggio(esiti.ok.length === 1 ? 'Assenza inserita' : `${esiti.ok.length} assenze inserite`);
    const eraTolte = mostraDecisioniTolte(tolte);
    // se l'assenza lascia incarichi da coprire, propongo di decidere subito
    if (!eraTolte && !esiti.gia.length && !esiti.errori.length && esiti.ok.length) {
      const scoperti = await api('GET', `/api/scoperti?da=${esiti.ok[0]}&a=${esiti.ok[esiti.ok.length - 1]}`).catch(() => []);
      proponiDecisioni(scoperti.length, scoperti[0]?.data);
    }
    if (esiti.ok.length) vistaAdmin();
  };
  return h('div', { class: 'form-assenza' },
    h('label', { for: 'ar-op' }, 'Operatore', op),
    h('label', { for: 'ar-dal' }, 'Dal giorno', dal),
    h('label', { for: 'ar-al' }, 'Al giorno (se sono più giorni)', al),
    h('label', { for: 'ar-tipo' }, 'Quando', tipo),
    h('label', { for: 'ar-motivo' }, 'Motivo', motivo),
    h('button', { class: 'primario', onclick: inserisci }, 'Inserisci assenza'));
}

async function sRichieste(el) {
  const pend = (await prova(() => api('GET', '/api/richieste'))) || [];
  stato.richieste = pend;
  const elenco = ((await prova(() => api('GET', `/api/assenze?da=${lunedi(oggi())}&a=${piu(lunedi(oggi()), 34)}`))) || []).filter((x) => x.stato === 'approvata');
  const gruppi = raggruppaRichieste(pend);
  const annulla = async (x) => {
    if (!(await conferma(`Annulli l'assenza di ${x.nome} (${dataFrase(x.data)}, ${descrAssenza(x.tipo)})? Tornerà presente e le sostituzioni già decise per lui o lei verranno annullate.`))) return;
    const r = await prova(() => api('DELETE', `/api/assenze/${x.id}`));
    if (!r) return;
    // se c'erano sostituzioni già decise sono state tolte: dico chi le aveva così lo può avvisare
    const chi = [...new Set((r.sostituzioni_tolte || []).flatMap((t) => t.sostituti.map((s) => s.nome)))];
    messaggio(chi.length ? `Assenza annullata. Sostituzioni tolte: avvisa ${chi.join(', ')}` : 'Assenza annullata', false, chi.length ? 10000 : 0);
    vistaAdmin();
  };
  const tab = tabella(['Giorno', 'Operatore', 'Quando', 'Stato', 'Motivo', { t: '', nosort: true }],
    elenco.map((x) => {
      const doppione = x.tipo !== 'GIORNO' && elenco.some((y) => y.operatore_id === x.operatore_id && y.data === x.data && y.tipo === 'GIORNO');
      return h('tr', null,
        h('td', { 'data-v': x.data }, dataLunga(x.data)), h('td', null, x.nome), h('td', null, QUANDO_BREVE[x.tipo]),
        h('td', null, x.oltre_massimale ? h('span', { class: 'badge attesa', title: 'Approvata oltre il massimo di assenti' }, 'oltre il massimo') : h('span', { class: 'badge ok' }, 'approvata'),
          doppione ? h('span', { class: 'badge no', title: 'C\'è già l\'assenza di giorno intero: questa è un doppione, puoi annullarla' }, 'doppione') : null),
        h('td', null, x.motivo || h('span', { class: 'muto' }, '—')),
        h('td', { class: 'azione' }, h('button', { type: 'button', onclick: () => annulla(x) }, 'Annulla')));
    }), 'Nessuna assenza approvata nelle prossime settimane.');
  aggiungi(el,
    boxAnnulli(),
    h('div', { class: 'guida' }, h('strong', null, 'Come funziona: '),
      `ogni richiesta di assenza di un operatore deve essere approvata da te. Finché non decidi, l'operatore resta in servizio e non si cercano sostituti. Se approvandola si supera il massimo di ${stato.imp.massimale_assenti} ${stato.imp.massimale_assenti === 1 ? 'assente' : 'assenti'} per fascia serve una motivazione; se rifiuti puoi spiegare perché e l'operatore lo legge.`),
    h('h3', { class: 'sez-titolo' }, `Da approvare (${gruppi.length})`),
    gruppi.length ? h('div', { class: 'richieste' }, gruppi.map(cartaRichiesta))
      : h('div', { class: 'vuoto' }, h('strong', null, 'Nessuna richiesta da approvare'), 'Quando un operatore chiede un\'assenza la vedrai qui, e in cima a ogni pagina, con il motivo.'),
    h('h3', { class: 'sez-titolo' }, 'Inserisci un\'assenza tu'),
    h('div', { class: 'aiuto' }, 'Per un\'assenza già concordata: vale subito, senza richiesta.'),
    formInserisciAssenza(),
    h('h3', { class: 'sez-titolo' }, 'Assenze approvate nelle prossime settimane'),
    tab);
}

async function sProposte(el) {
  if (!stato.dataProposte) stato.dataProposte = oggi();
  const out = h('div', { class: 'proposte' });
  const giornoTxt = h('span', { class: 'giorno-scelto' });
  const data = h('input', { type: 'date', value: stato.dataProposte, 'aria-label': 'Data', onchange: () => vai(data.value) });
  const vai = (d) => { if (!d) return; data.value = d; stato.dataProposte = d; carica(); };
  // frecce: giorno lavorativo precedente / successivo
  const sposta = (n) => { let d = piu(data.value || oggi(), n); while (giornoDi(d) > 4 || chiuso(d)) d = piu(d, n); vai(d); };
  async function carica() {
    giornoTxt.textContent = `${GIORNI_TUTTI[giornoDi(data.value)]} ${fmt(data.value)}${data.value === oggi() ? ' (oggi)' : ''}`;
    out.replaceChildren(h('div', { class: 'scheletro', 'aria-busy': 'true' }, Array.from({ length: 4 }, () => h('div', { class: 'barra-s' }))));
    let r;
    try { r = await api('GET', `/api/proposte?data=${data.value}`); } catch (e) {
      out.replaceChildren(h('div', { class: 'vuoto' },
        h('strong', null, e.codice === 'GIORNO_NON_LAVORATIVO' ? 'Sabato e domenica non si lavora' : 'Impossibile calcolare le proposte'), h('p', null, e.message)));
      return;
    }
    out.replaceChildren(...vistaProposte(r));
  }
  el.append(h('h2', null, 'Proposte di riassegnazione'),
    h('div', { class: 'barra-strumenti' },
      h('button', { onclick: () => sposta(-1), 'aria-label': 'Giorno lavorativo precedente' }, '◀'), data,
      h('button', { onclick: () => sposta(1), 'aria-label': 'Giorno lavorativo successivo' }, '▶'),
      h('button', { onclick: () => vai(oggi()) }, 'Oggi'), giornoTxt),
    out);
  carica();
}

function vistaProposte(r) {
  const nodi = [];
  if (r.chiuso) return [h('div', { class: 'vuoto' }, h('strong', null, 'Ufficio chiuso'), h('p', null, `${r.chiuso}: in questo giorno non c'è niente da coprire.`))];
  if (r.voci.length) {
    const btn = h('button', { class: 'primario', onclick: async () => {
      const voci = carte.map((c) => c.decisione()).filter(Boolean);
      if (!voci.length) return;
      btn.disabled = true;
      const x = await prova(() => api('POST', `/api/proposte/${r.proposta_id}`, { azione: 'conferma', voci }));
      if (x) {
        const base = `Fatto: ${x.decise} ${x.decise === 1 ? 'decisione registrata' : 'decisioni registrate'}`;
        // chi sostituisce trova l'avviso nel sito; chi non ha ancora l'accesso lo deve avvisare lei
        if (x.senza_accesso?.length) messaggio(`${base}. Non hanno ancora l'accesso al sito, avvisali tu: ${x.senza_accesso.join(', ')}`, false, 12000);
        else messaggio(`${base}. Chi sostituisce trova l'avviso nella sua pagina`, false, 5000);
        await vistaAdmin();
      } else btn.disabled = false;
    } }, 'Conferma');
    const riepilogo = h('span', { class: 'aiuto' });
    const aggiorna = () => {
      const n = carte.filter((c) => c.decisione()).length;
      const errori = carte.some((c) => c.errore());
      const restano = r.voci.length - n;
      btn.disabled = !n || errori;
      btn.textContent = n ? `Conferma ${n} ${n === 1 ? 'decisione' : 'decisioni'}` : 'Conferma';
      riepilogo.textContent = errori ? 'Correggi le voci segnate in rosso.'
        : restano ? `${restano} ${restano === 1 ? 'voce resta' : 'voci restano'} da decidere: ${restano === 1 ? 'rimane' : 'rimangono'} negli avvisi.` : 'Hai deciso tutto per questo giorno.';
    };
    const carte = r.voci.map((v, i) => cartaVoce(v, i, r, aggiorna));
    nodi.push(
      h('div', { class: 'guida' }, h('strong', null, 'Come funziona: '),
        'per ogni incarico scoperto il programma indica la ★ migliore scelta e perché (chi è libero, chi conosce già l\'incarico, chi ha fatto meno sostituzioni). ',
        'Per rosso, reception e verde la mette già; per gli sportelli decidi tu. Poi premi «Conferma»: le voci confermate spariscono dagli avvisi e passano in «Già decise», dove puoi annullarle. ',
        'Chi sostituisce trova l\'incarico in più nella sua pagina e preme «Ho visto»: in «Già decise» vedi se l\'ha visto.'),
      h('div', { class: 'riga' }, h('h2', null, `Da decidere (${r.voci.length})`),
        h('button', { onclick: () => {
          const n = carte.filter((c) => c.usaMigliore()).length;
          messaggio(n ? `Messa la migliore scelta in ${n} ${n === 1 ? 'voce' : 'voci'}: controlla e premi «Conferma»` : 'Nessuna scelta possibile: nessuno è libero', !n);
        } }, '★ Usa le migliori scelte per tutte')),
      ...carte.map((c) => c.el),
      h('div', { class: 'barra-conferma' }, btn, riepilogo));
    aggiorna();
  } else {
    nodi.push(h('div', { class: 'vuoto' }, h('strong', null, 'Niente da decidere'),
      h('p', null, r.decise.length ? 'Tutti gli incarichi scoperti di questo giorno sono già stati decisi.' : 'In questo giorno nessun assente ha incarichi da coprire.')));
  }
  if (r.decise.length) {
    // accanto a ogni sostituto: ha visto l'avviso nella sua pagina?
    const AVVISO = { visto: ['ok', 'visto', 'Ha visto l\'avviso nella sua pagina'], non_visto: ['attesa', 'non ancora visto', 'L\'avviso è nella sua pagina, ma non l\'ha ancora aperto'],
      senza_accesso: ['no', 'avvisalo tu', 'Non ha ancora l\'accesso al sito: va avvisato di persona'] };
    const testoSostituto = (s) => [`${s.nome}${s.tipo === 'VERDE' ? ` (${numIt(s.ore)} h verde)` : s.tipo === 'ROSSO' ? ' (linea rossa)' : ''}`,
      AVVISO[s.avviso] ? h('span', { class: `badge ${AVVISO[s.avviso][0]} avviso-stato`, title: AVVISO[s.avviso][2] }, AVVISO[s.avviso][1]) : null];
    nodi.push(h('h2', null, `Già decise (${r.decise.length})`),
      tabella(['Fascia', 'Assente', 'Incarico', 'Decisione', { t: '', nosort: true }], r.decise.map((c) => h('tr', null,
        h('td', null, fasciaEstesa(c.fascia)), h('td', null, c.assente), h('td', null, h('span', { class: `tag ${c.tipo.replace(' ', '-')}` }, SIGLE[c.tipo] ?? c.tipo), ' ', descrIncarico(c)),
        h('td', null, c.esito === 'scoperto' ? h('span', { class: 'badge attesa' }, 'lasciato scoperto')
          : ['Sostituito da ', ...c.sostituti.flatMap((s, i) => [i ? ', ' : null, h('span', { class: 'sostituto' }, testoSostituto(s))])]),
        h('td', { class: 'num' }, h('button', { onclick: async () => {
          if (!(await conferma(`Annullare la decisione su ${c.assente} (${fasciaEstesa(c.fascia)})? Le sostituzioni vengono tolte e l'incarico torna da decidere.`))) return;
          const x = await prova(() => api('DELETE', `/api/coperture/${c.id}`));
          if (x) { messaggio('Decisione annullata: l\'incarico è tornato da decidere'); vistaAdmin(); }
        } }, 'Annulla decisione'))))));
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

  // persona per rosso, reception, sportello e altro: prima quelli proposti dal programma, poi gli altri presenti
  let persona = null;
  let boxMigliore = null;
  if (haPersona) {
    const opz = (o) => h('option', { value: o.id }, `${o.id === migliore?.operatore_id ? '★ ' : ''}${o.nome}${occupati.has(o.id) ? ' (ha già un incarico)' : ''}`);
    const consigliati = proposti.map((id) => presenti.find((o) => o.id === id)).filter(Boolean);
    persona = h('select', { 'aria-label': 'Chi sostituisce' },
      h('option', { value: '' }, '— scegli —'),
      consigliati.length ? h('optgroup', { label: v.candidato ? 'Proposti (ne hanno fatte meno)' : 'Consigliati (liberi, meno carichi)' }, consigliati.map(opz)) : null,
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
  const righe = h('div', { class: 'righe-verde' });
  const totale = h('div', { class: 'aiuto' });
  function rigaVerde(opId, ore) {
    const sel = h('select', { 'aria-label': 'Chi fa le ore di verde' },
      [...presenti].sort((a, b) => carico(a.id) - carico(b.id)).map((o) => h('option', { value: o.id }, `${o.nome} (${carico(o.id)} h verde in settimana)`)));
    const giaDentro = new Set([...righe.children].map((rg) => rg.leggi().operatore_id));
    const libera = [...presenti].sort((a, b) => carico(a.id) - carico(b.id)).find((o) => !giaDentro.has(o.id)) ?? presenti[0];
    sel.value = String(opId ?? libera?.id ?? '');
    const inp = h('input', { type: 'number', min: '0.5', step: '0.5', value: ore, 'aria-label': 'Ore', class: 'ore-input' });
    const nota = h('span', { class: 'nota' });
    const riga = h('div', { class: 'riga-verde' }, sel, inp, h('span', null, 'h'),
      h('button', { type: 'button', 'aria-label': 'Togli questa persona', onclick: () => { riga.remove(); modo = 'sostituisci'; cambia(); } }, '×'), nota);
    riga.leggi = () => ({ operatore_id: Number(sel.value), ore: Number(inp.value) });
    riga.sel = sel;
    riga.nota = nota;
    sel.addEventListener('change', () => { modo = 'sostituisci'; cambia(); });
    inp.addEventListener('input', () => { modo = 'sostituisci'; cambia(); });
    return riga;
  }
  const metti = (assegnazioni) => righe.replaceChildren(...assegnazioni.map((a) => rigaVerde(a.operatore_id, a.ore)));
  let oltre = null;
  if (haVerde) {
    metti(v.verde.entro_tetto.assegnazioni);
    if (v.verde.oltre_tetto) {
      oltre = h('input', { type: 'checkbox', onchange: () => { metti(oltre.checked ? v.verde.oltre_tetto.assegnazioni : v.verde.entro_tetto.assegnazioni); modo = 'sostituisci'; cambia(); } });
    }
  }

  // tre scelte semplici
  let modo = (haVerde && v.verde.entro_tetto.assegnazioni.length) || persona?.value ? 'sostituisci' : 'dopo';
  const bottoni = {
    sostituisci: h('button', { type: 'button', onclick: () => { modo = 'sostituisci'; cambia(); } }, 'Sostituisci'),
    scoperto: h('button', { type: 'button', onclick: () => { modo = 'scoperto'; cambia(); } }, v.tipo === 'SPORTELLO' ? 'Lascia scoperto (chiuso)' : 'Lascia scoperto'),
    dopo: h('button', { type: 'button', onclick: () => { modo = 'dopo'; cambia(); } }, 'Decidi dopo'),
  };
  const corpo = h('div', { class: 'corpo-voce' });
  const esito = h('div', { class: 'esito' });

  const spiega = {
    VERDE: v.ore
      ? `Ore di verde da coprire: ${numIt(v.ore)} h. Chi sostituisce prende un pezzo da ${numIt(minimo)} h o da ${numIt(minimo * 2)} h, mai altro: il programma li dà a più persone possibile, senza superare il tetto di ${numIt(tetto)} h a testa nella settimana.${Math.round(v.ore * 2) % Math.round(minimo * 2) ? ' Le ore che avanzano e non fanno un pezzo intero le scegli tu.' : ''}`
      : 'Nella griglia questo verde non ha ore indicate, quindi il programma non può dividerle: aggiungi tu chi lo fa e per quante ore, oppure lascialo scoperto.',
    'VERDE ROSSO': `${v.ore ? `Ore di verde da coprire: ${numIt(v.ore)} h` : 'Ore di verde non indicate nella griglia (scegli tu quante)'}, più la linea rossa. La linea rossa non si spezza: il programma la dà, con le sue ore di verde, a una sola persona, scegliendo chi ne ha fatte meno e ha spazio sotto il tetto.`,
    RECEPTION: 'Il programma propone chi ha fatto meno reception nel ciclo.',
    SPORTELLO: 'Per gli sportelli il programma non sceglie da solo: ti indica la migliore scelta e perché. Decidi tu chi va, oppure lascia lo sportello chiuso.',
    ALTRO: 'Scegli tu chi lo sostituisce, oppure lascialo scoperto.',
  }[v.tipo];
  if (haVerde) {
    corpo.append(h('div', { class: 'parte' }, h('div', { class: 'etichetta-parte' }, v.ore ? `Verde (${numIt(v.ore)} h): chi fa le ore?` : 'Verde: chi lo fa e per quante ore?'), righe,
      h('div', { class: 'riga' }, h('button', { type: 'button', onclick: () => { righe.append(rigaVerde(null, 0.5)); modo = 'sostituisci'; cambia(); } }, '+ Aggiungi persona'), totale),
      oltre ? h('label', { class: 'check' }, oltre, ` Usa la versione che copre tutte le ore superando il tetto (${v.verde.oltre_tetto.assegnazioni.map((a) => `${nomeDi(a.operatore_id)} ${numIt(a.ore)} h`).join(', ')})`) : null,
      // per la linea rossa le ore seguono la persona scelta qui sotto: non serve una seconda proposta
      v.tipo === 'VERDE' && v.verde.entro_tetto.assegnazioni.length ? h('div', { class: 'box-migliore' },
        h('div', { class: 'etichetta-parte' }, 'Migliore divisione del programma (e perché)'),
        h('div', { class: 'scelta migliore' },
          h('span', { class: 'nome-scelta' }, '★ ', h('b', null, v.verde.entro_tetto.assegnazioni.map((a) => `${nomeDi(a.operatore_id)} ${numIt(a.ore)} h`).join(', '))),
          h('span', { class: 'motivi' }, `pezzi da ${numIt(minimo)} h (o da ${numIt(minimo * 2)} h) a chi ha meno ore di verde nella settimana, senza superare il tetto di ${numIt(tetto)} h${v.verde.entro_tetto.scoperte ? ` (restano ${numIt(v.verde.entro_tetto.scoperte)} h)` : ''}`),
          h('button', { type: 'button', onclick: () => { metti(v.verde.entro_tetto.assegnazioni); if (oltre) oltre.checked = false; modo = 'sostituisci'; cambia(); } }, 'Usa la migliore'))) : null));
  }
  if (haPersona) {
    const chi = { 'VERDE ROSSO': 'Linea rossa: chi la prende?', RECEPTION: 'Reception: chi la prende?', SPORTELLO: `Sportello ${v.etichetta || ''}: chi ci va?`, ALTRO: 'Chi lo sostituisce?' }[v.tipo];
    const scegli = (id) => { persona.value = String(id); modo = 'sostituisci'; cambia(); };
    const rigaScelta = (c, prima) => h('div', { class: `scelta${prima ? ' migliore' : ''}` },
      h('span', { class: 'nome-scelta' }, prima ? '★ ' : '', h('b', null, c.nome)),
      h('span', { class: 'motivi' }, c.motivi.join(' · ')),
      h('button', { type: 'button', 'data-id': c.operatore_id, 'data-testo': prima ? 'Usa la migliore' : 'Scegli', onclick: () => scegli(c.operatore_id) }, prima ? 'Usa la migliore' : 'Scegli'));
    const altre = classifica.filter((c) => c !== migliore && (c.libero || !migliore)).slice(0, migliore ? 2 : 3);
    boxMigliore = classifica.length ? h('div', { class: 'box-migliore' },
      h('div', { class: 'etichetta-parte' }, migliore ? 'Migliore scelta del programma (e perché)' : 'Nessuno è libero in questa fascia: chi ha già un incarico'),
      migliore ? rigaScelta(migliore, true) : null,
      altre.map((c) => rigaScelta(c, false))) : null;
    corpo.append(h('div', { class: 'parte' }, h('div', { class: 'etichetta-parte' }, chi), persona, boxMigliore));
  }

  const el = h('section', { class: 'carta-voce', 'aria-label': `${v.assente}, ${fasciaEstesa(v.fascia)}` },
    h('div', { class: 'testa-voce' },
      h('div', null, h('strong', null, v.assente), ` è assente · ${fasciaEstesa(v.fascia)} · `,
        h('span', { class: `tag ${v.tipo.replace(' ', '-')}` }, SIGLE[v.tipo] ?? v.tipo), ' ', descrIncarico(v)),
      h('div', { class: 'gruppo modi', role: 'group', 'aria-label': 'Decisione' }, bottoni.sostituisci, bottoni.scoperto, bottoni.dopo)),
    h('p', { class: 'aiuto' }, spiega), corpo, esito);

  let errore = false;
  function cambia() {
    for (const [k, b] of Object.entries(bottoni)) { b.classList.toggle('primario', k === modo); b.setAttribute('aria-pressed', String(k === modo)); }
    corpo.classList.toggle('spento', modo !== 'sostituisci');
    boxMigliore?.querySelectorAll('button[data-id]').forEach((b) => {
      const scelto = modo === 'sostituisci' && persona.value === b.dataset.id;
      b.disabled = scelto;
      b.textContent = scelto ? '✓ Scelto' : b.dataset.testo;
    });
    errore = false;
    let testo;
    let classe = '';
    if (modo === 'dopo') testo = 'Non cambia nulla: resta negli avvisi finché non decidi.';
    else if (modo === 'scoperto') testo = 'Con «Conferma» resterà scoperto (deciso da te) e l\'avviso sparisce.';
    else {
      const parti = [];
      const avvisi = [];
      if (haVerde) {
        const lette = [...righe.children].map((rg) => ({ rg, ...rg.leggi() }));
        let tot = 0;
        const viste = new Set();
        for (const x of lette) {
          x.rg.nota.textContent = '';
          x.rg.classList.remove('errata');
          if (!(x.ore > 0) || Math.abs(Math.round(x.ore * 2) / 2 - x.ore) > 1e-9) { errore = true; x.rg.classList.add('errata'); x.rg.nota.textContent = 'ore a mezz\'ora (0,5 - 1 - 1,5...)'; continue; }
          if (viste.has(x.operatore_id)) { errore = true; x.rg.classList.add('errata'); x.rg.nota.textContent = 'persona già inserita'; continue; }
          viste.add(x.operatore_id);
          tot += x.ore;
          const dopo = carico(x.operatore_id) + x.ore;
          if (dopo > tetto) x.rg.nota.textContent = `supera il tetto: arriva a ${numIt(dopo)} h nella settimana`;
          else if (v.tipo === 'VERDE' && x.ore !== minimo && x.ore !== minimo * 2) x.rg.nota.textContent = `di solito ${numIt(minimo)} h o ${numIt(minimo * 2)} h`;
          parti.push(`${nomeDi(x.operatore_id)} +${numIt(x.ore)} h verde`);
        }
        if (v.tipo === 'VERDE' && lette.some((x) => x.ore > 0 && x.ore !== minimo && x.ore !== minimo * 2)) avvisi.push(`ci sono pezzi di verde diversi da ${numIt(minimo)} h o ${numIt(minimo * 2)} h`);
        if (v.tipo === 'VERDE ROSSO' && persona?.value && lette.some((x) => x.ore > 0 && x.operatore_id !== Number(persona.value))) avvisi.push('le ore di verde vanno a una persona diversa da chi prende la linea rossa: di solito si danno insieme');
        totale.textContent = v.ore ? `Totale ${numIt(tot)} h su ${numIt(v.ore)} h` : `Totale ${numIt(tot)} h`;
        if (v.ore && tot > v.ore + 1e-9) { errore = true; avvisi.push(`hai assegnato ${numIt(tot)} h, ne servono ${numIt(v.ore)}`); }
        else if (v.ore && tot < v.ore - 1e-9) avvisi.push(`restano scoperte ${numIt(v.ore - tot)} h di verde`);
      }
      if (persona?.value) {
        const cosa = { 'VERDE ROSSO': 'la linea rossa', RECEPTION: 'la reception', SPORTELLO: `lo sportello ${v.etichetta || ''}`.trim(), ALTRO: 'l\'incarico' }[v.tipo];
        parti.push(`${nomeDi(Number(persona.value))} prende ${cosa}`);
      } else if (v.tipo === 'VERDE ROSSO') avvisi.push('la linea rossa resta scoperta');
      if (errore) { testo = `Da correggere: ${avvisi.length ? avvisi.join('; ') : 'controlla le righe segnate in rosso'}.`; classe = 'err'; }
      else if (!parti.length) { testo = 'Scegli almeno una persona, oppure «Lascia scoperto» o «Decidi dopo».'; classe = 'warn'; }
      else {
        const frase = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
        testo = frase(`Con «Conferma»: ${parti.join('; ')}`) + (avvisi.length ? ` ${frase(`Attenzione: ${avvisi.join('; ')}`)}` : '');
        classe = avvisi.length ? 'warn' : 'ok';
      }
    }
    esito.className = `esito ${classe}`;
    esito.textContent = testo;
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
    if (haVerde && v.verde.entro_tetto.assegnazioni.length) { metti(v.verde.entro_tetto.assegnazioni); if (oltre) oltre.checked = false; fatto = true; }
    if (haPersona && migliore) { persona.value = String(migliore.operatore_id); fatto = true; }
    if (fatto) modo = 'sostituisci';
    cambia();
    return fatto;
  };
  return { el, decisione, errore: () => errore, usaMigliore };
}

const nomeOp = (id) => stato.operatori.find((o) => o.id === id)?.nome ?? `#${id}`;

// rotazione
// un ciclo = 3 settimane di fila dal lunedì di inizio ciclo (impostazioni). Il ciclo 1 è il primo
const cicloDi = (iso) => Math.floor(Math.round((Date.parse(lunedi(iso)) - Date.parse(lunedi(stato.imp.ancora_ciclo))) / 604800000) / 3);
const inizioCiclo = (n) => piu(lunedi(stato.imp.ancora_ciclo), n * 21);
const periodoCiclo = (n) => `dal ${fmt(inizioCiclo(n)).slice(0, 5)} al ${fmt(piu(inizioCiclo(n), 18)).slice(0, 5)}`;

async function sRotazione(el) {
  const attuale = Math.max(0, cicloDi(oggi()));
  let ciclo = Math.min(Math.max(stato.cicloRotazione ?? attuale, 0), attuale);
  const dettaglio = h('div', { class: 'conteggi-ciclo' });
  const proposta = h('div', { class: 'proposta-rotazione' });
  const scelta = h('select', { id: 'rot-ciclo', onchange: () => { ciclo = Number(scelta.value); stato.cicloRotazione = ciclo; proposta.replaceChildren(); carica(); } },
    Array.from({ length: Math.min(attuale, 8) + 1 }, (_, i) => attuale - i).map((n) =>
      h('option', { value: n, selected: n === ciclo }, `Ciclo ${n + 1} · ${periodoCiclo(n)}${n === attuale ? ' (in corso)' : ''}`)));

  async function carica() {
    dettaglio.replaceChildren(h('div', { class: 'scheletro', 'aria-busy': 'true' }, Array.from({ length: 4 }, () => h('div', { class: 'barra-s' }))));
    const [conteggi, sett] = await Promise.all([
      api('GET', `/api/conteggi?ciclo=${ciclo}`).catch(() => []),
      api('GET', `/api/cambiamenti?da=${inizioCiclo(ciclo)}&a=${piu(inizioCiclo(ciclo), 20)}`).catch(() => null),
    ]);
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
    const righe = conteggi.map((c, i) => {
      const barra = h('span', { class: 'barra-carico', 'aria-hidden': 'true' }, h('span'));
      barra.firstChild.style.width = `${Math.round((carico[i] / massimo) * 100)}%`;
      return h('tr', { 'data-id': c.operatore_id, tabindex: '0', onclick: () => dettaglioOperatore(c, fatte.get(c.operatore_id) ?? []),
        onkeydown: (e) => { if (e.key === 'Enter') dettaglioOperatore(c, fatte.get(c.operatore_id) ?? []); } },
      h('td', null, h('div', { class: 'cella-operatore' }, avatar(c.nome), h('span', { class: 'nome-op' }, c.nome))),
      h('td', { class: 'num' }, numIt(c.verde)),
      h('td', { class: `num${c.extra ? ' extra' : ' muto'}` }, c.extra ? `+${numIt(c.extra)}` : '0'),
      h('td', { class: 'num totale', 'data-v': String(carico[i]).padStart(8, '0') }, h('b', null, numIt(carico[i])), barra),
      h('td', { class: 'num' }, c.rosso), h('td', { class: 'num' }, c.reception));
    });
    dettaglio.replaceChildren(
      h('div', { class: 'guida extra-guida' }, h('strong', null, 'Come funzionano le ore extra'),
        h('ul', null,
          h('li', null, 'Un ', h('b', null, 'ciclo'), ' sono 3 settimane di fila (settimana tipo 1, 2, 3). Finito il ciclo si ricomincia dalla 1 e la rotazione cambia le persone che fanno verde, linea rossa e reception.'),
          h('li', null, 'Le ', h('b', null, 'ore extra'), ' sono le ', h('b', null, 'ore di numero verde fatte in più'), ' da una persona perché sostituisce un collega assente (esempio: Operatore 9 prende 1 h di verde di Operatore 1).'),
          h('li', null, 'Si contano quando confermi la sostituzione in «Proposte del giorno». Se annulli la decisione o l\'assenza, si tolgono.'),
          h('li', null, 'La rotazione le somma alle ore di verde della griglia (colonna «Verde totale»): chi ne ha fatte molte riceve meno verde nel ciclo dopo.'),
          h('li', null, 'Le colonne «Linee rosse» e «Reception» contano già anche le sostituzioni fatte nel ciclo.')),
        h('div', { class: 'esito-extra' }, extraTot
          ? `In questo ciclo: ${numIt(extraTot)} h extra in tutto, fatte da ${conExtra} ${conExtra === 1 ? 'persona' : 'persone'}. Clicca una riga per vedere da dove vengono.`
          : `In questo ciclo nessuna sostituzione di verde è stata ancora confermata, per questo le ore extra sono 0.${ciclo !== attuale ? ` Il ciclo in corso è il ${attuale + 1}.` : ''}`)),
      tabella([
        'Operatore',
        { t: 'Verde in griglia', num: true, title: 'Ore di numero verde nelle 3 settimane tipo (compresa la linea rossa)' },
        { t: 'Ore extra', num: true, title: 'Ore di verde fatte in più come sostituto nel ciclo scelto' },
        { t: 'Verde totale', num: true, title: 'Verde in griglia + ore extra: è quello che la rotazione usa per decidere chi ha lavorato di più' },
        { t: 'Linee rosse', num: true, title: 'Nelle 3 settimane tipo, più le sostituzioni del ciclo' },
        { t: 'Reception', num: true, title: 'Nelle 3 settimane tipo, più le sostituzioni del ciclo' },
      ], righe, 'Nessun operatore.'));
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

  const btnProponi = h('button', { class: 'primario', onclick: async () => {
    proposta.replaceChildren();
    const r = await prova(() => api('POST', '/api/rotazione', { ciclo }));
    if (!r) return;
    if (!r.cambi.length) {
      proposta.replaceChildren(h('div', { class: 'esito ok' }, 'Nessun cambio proposto: con questi conteggi la distribuzione è già equa.'));
      return;
    }
    const chiudi = () => proposta.replaceChildren();
    proposta.replaceChildren(h('section', { class: 'carta-proposta' },
      h('h3', null, `Proposta: ${r.cambi.length} ${r.cambi.length === 1 ? 'cambio' : 'cambi'} nelle settimane tipo`),
      h('p', { class: 'aiuto' }, 'Non cambia niente finché non premi «Accetta». Le persone cambiano posto, gli incarichi (giorno, fascia, ore) restano quelli.',
        r.invariati ? ` Altri ${r.invariati} incarichi restano alla stessa persona e non sono nell'elenco.` : ''),
      // l'avviso va prima della tabella: con tante righe in fondo non lo vedrebbe nessuno
      r.scoperti.length ? h('div', { class: 'avviso' },
        h('strong', null, `${r.scoperti.length} ${r.scoperti.length === 1 ? 'incarico non si riesce' : 'incarichi non si riescono'} a riassegnare senza violare i vincoli: restano a chi li ha adesso`),
        h('ul', null, r.scoperti.map((x) => h('li', null, `Settimana ${x.settimana}, ${GIORNI[x.giorno].toLowerCase()} ${fasciaEstesa(x.fascia)}: ${nomeIncarico(x)}${x.persona ? ` (resta a ${x.persona})` : ''}. Perché: ${x.motivo}.`)))) : null,
      tabella(['Sett.', 'Giorno', 'Fascia', 'Incarico', 'Da', 'A'],
        r.cambi.map((c) => h('tr', null, h('td', null, c.settimana), h('td', null, GIORNI[c.giorno]), h('td', null, c.fascia), h('td', null, `${c.tipo}${c.ore ? ` ${numIt(c.ore)} h` : ''}`), h('td', null, c.da), h('td', null, h('b', null, c.a))))),
      h('div', { class: 'riga' },
        h('button', { class: 'primario', onclick: async () => {
          if (!(await conferma(`Applichi i ${r.cambi.length} cambi? Le settimane tipo cambiano subito.`))) return;
          const x = await prova(() => api('POST', `/api/rotazione/${r.proposta_id}`, { azione: 'accetta' }));
          if (x) { messaggio('Nuova assegnazione applicata'); vistaAdmin(); }
        } }, 'Accetta e applica'),
        h('button', { class: 'pericolo', onclick: async () => { await prova(() => api('POST', `/api/rotazione/${r.proposta_id}`, { azione: 'rifiuta' })); chiudi(); } }, 'Rifiuta'))));
  } }, 'Proponi la nuova rotazione');

  aggiungi(el,
    h('div', { class: 'guida' }, h('strong', null, 'A cosa serve: '),
      'ogni 3 settimane (un ciclo) il programma può ridistribuire numero verde, linea rossa e reception tra le persone in rotazione, in modo equo: chi ha lavorato di più nel ciclo riceve meno incarichi nel successivo. Gli sportelli restano fissi.'),
    h('div', { class: 'barra-strumenti' },
      h('label', { class: 'inline sx', for: 'rot-ciclo' }, 'Conteggi del ciclo:'), scelta, btnProponi,
      h('span', { class: 'aiuto' }, 'Per la rotazione scegli il ciclo che sta per finire o è appena finito.')),
    proposta, dettaglio);
  carica();
}

// propongo il codice di accesso dal nome: "Mario Rossi" -> "mrossi"
function suggerisciCodice(nome) {
  const parti = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).map((p) => p.replace(/[^a-z0-9]/g, '')).filter(Boolean);
  if (!parti.length) return '';
  return (parti.length === 1 ? parti[0] : parti[0][0] + parti[parti.length - 1]).slice(0, 20);
}

function nuovoOperatore() {
  const nome = h('input', { id: 'no-nome', maxlength: 80, required: true, autocomplete: 'off', placeholder: 'es. Mario Rossi' });
  const codice = h('input', { id: 'no-codice', maxlength: 20, required: true, autocomplete: 'off', placeholder: 'es. mrossi' });
  const pos = h('input', { id: 'no-pos', type: 'number', min: 1, placeholder: 'facoltativa' });
  let codiceModificato = false;
  codice.addEventListener('input', () => { codiceModificato = true; });
  nome.addEventListener('input', () => { if (!codiceModificato) codice.value = suggerisciCodice(nome.value); });
  const crea = async (conInvito) => {
    if (!nome.value.trim() || !codice.value.trim()) { messaggio('Compila nome e codice', true); return; }
    const r = await prova(() => api('POST', '/api/operatori', { nome: nome.value.trim(), codice: codice.value.trim(), posizione: pos.value ? Number(pos.value) : undefined }));
    if (!r) return;
    messaggio(`Operatore "${nome.value.trim()}" creato`);
    let codici = null;
    if (conInvito) {
      const inv = await prova(() => api('POST', '/api/inviti', { operatore_id: r.id }));
      if (inv) codici = [[nome.value.trim(), codice.value.trim().toLowerCase(), inv.codice]];
    }
    await vistaAdmin();
    if (codici) mostraCodici(codici);
  };
  apriCassetto('Nuovo operatore',
    h('p', { class: 'aiuto' }, 'Compila i dati, poi crea l\'invito: l\'operatore lo userà per registrarsi e scegliere la sua password.'),
    h('form', { onsubmit: (ev) => { ev.preventDefault(); crea(true); } },
      h('label', { for: 'no-nome' }, 'Nome e cognome *'), nome,
      h('label', { for: 'no-codice' }, 'Codice utente *'), codice,
      h('div', { class: 'aiuto' }, 'È il nome con cui accederà al sito (2-20 caratteri: lettere, cifre, . _ -). Si propone da solo dal nome; dopo la registrazione non si può più cambiare.'),
      h('label', { for: 'no-pos' }, 'Posizione nell\'Excel'), pos,
      h('div', { class: 'aiuto' }, 'Numero d\'ordine nel file Excel delle settimane tipo. Puoi lasciarla vuota.'),
      h('div', { class: 'riga' },
        h('button', { class: 'primario' }, 'Crea operatore e invito'),
        h('button', { type: 'button', onclick: () => crea(false) }, 'Solo crea'))));
  nome.focus();
}

// operatori
// accesso di un operatore: da invitare -> invitato (codice dato, non ancora usato) -> attivo. "reimposta" = nuovo invito per chi ha già l'accesso
const statoAccesso = (o) => (o.registrato ? (o.invito_scade ? 'reimposta' : 'attivo') : (o.invito_scade ? 'invitato' : 'da_invitare'));
const scadenzaTxt = (ts) => new Date(ts).toLocaleDateString('it-IT');
function pillAccesso(o) {
  const s = statoAccesso(o);
  if (s === 'attivo') return h('span', { class: 'badge ok' }, 'Accesso attivo');
  if (s === 'da_invitare') return h('span', { class: 'badge neutro' }, 'Da invitare');
  return h('span', { class: 'badge attesa', title: `${s === 'invitato' ? 'Invito creato e non ancora usato' : 'Nuova password in corso'}: il codice scade il ${scadenzaTxt(o.invito_scade)}` },
    `${s === 'invitato' ? 'Invito' : 'Nuova password'} · scade ${scadenzaTxt(o.invito_scade).slice(0, 5)}`);
}
// crea un invito (o una reimpostazione, se ha già l'accesso) e mostra i codici da copiare
async function creaInviti(ops) {
  const codici = [];
  for (const o of ops) {
    const r = await prova(() => api('POST', '/api/inviti', { operatore_id: o.id, reimposta: Boolean(o.registrato) }));
    if (r) codici.push([o.nome, o.codice, r.codice]);
  }
  if (codici.length) { await vistaAdmin(); mostraCodici(codici); }
}

async function sOperatori(el) {
  const scelti = new Set();
  const assenze = await api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 30)}`).catch(() => []);
  const assenteOggi = new Set(assenze.filter((x) => x.data === oggi() && x.stato === 'approvata').map((x) => x.operatore_id));
  const tot = stato.operatori.length;
  const inattivi = await api('GET', '/api/operatori?inattivi=1').catch(() => []);
  const riquadroInattivi = inattivi.length ? h('details', { class: 'inattivi' },
    h('summary', null, `Operatori disattivati (${inattivi.length})`),
    h('p', { class: 'aiuto' }, 'Non entrano, non compaiono nella griglia né nelle proposte; lo storico di assenze e conteggi resta. Riattivandoli tornano come prima.'),
    h('ul', { class: 'lista-chiusure' }, inattivi.map((o) => h('li', null, h('span', { class: 'quando' }, o.nome), h('span', { class: 'muto' }, `codice ${o.codice}`),
      h('button', { type: 'button', onclick: async () => {
        if (await prova(() => api('POST', `/api/operatori/${o.id}/attivo`, { attivo: true }))) { messaggio(`${o.nome} è di nuovo attivo`); vistaAdmin(); }
      } }, 'Riattiva'))))) : null;
  const gruppiFiltro = {
    tutti: () => true,
    da_invitare: (o) => statoAccesso(o) === 'da_invitare',
    invito: (o) => ['invitato', 'reimposta'].includes(statoAccesso(o)),
    attivo: (o) => statoAccesso(o) === 'attivo',
    assenti: (o) => assenteOggi.has(o.id),
  };
  const nomiFiltro = { tutti: 'Tutti', da_invitare: 'Da invitare', invito: 'Invito in attesa', attivo: 'Con accesso', assenti: 'Assenti oggi' };
  const numero = (k) => stato.operatori.filter(gruppiFiltro[k]).length;
  if (!gruppiFiltro[stato.filtroOperatori] || (stato.filtroOperatori !== 'tutti' && !numero(stato.filtroOperatori))) stato.filtroOperatori = 'tutti';

  // posizioni uguali: l'ordine nell'Excel e nelle liste diventa ambiguo
  const perPosizione = new Map();
  for (const o of stato.operatori) if (o.posizione != null) perPosizione.set(o.posizione, [...(perPosizione.get(o.posizione) ?? []), o]);
  const doppie = [...perPosizione].filter(([, l]) => l.length > 1);
  const inDoppia = new Set(doppie.flatMap(([, l]) => l.map((o) => o.id)));

  const piede = h('div', { class: 'piede' });
  const barraSelezione = h('div', { class: 'barra-selezione', hidden: true, role: 'region', 'aria-label': 'Azioni sugli operatori selezionati' });
  const aggiorna = () => {
    const visibili = [...tab.tBodies[0].rows].filter((r) => !r.hidden && r.dataset.id).length;
    piede.textContent = `${visibili} di ${tot} operatori`;
    for (const b of document.querySelectorAll('.filtro')) b.setAttribute('aria-pressed', String(b.dataset.k === stato.filtroOperatori));
    const idonei = stato.operatori.filter((o) => scelti.has(o.id));
    barraSelezione.hidden = !idonei.length;
    barraSelezione.replaceChildren(h('span', null, h('b', null, idonei.length), ` ${idonei.length === 1 ? 'operatore selezionato' : 'operatori selezionati'}`),
      h('span', { class: 'riga' },
        h('button', { class: 'primario', onclick: () => creaInviti(idonei) }, `Crea ${idonei.length === 1 ? 'l\'invito' : `${idonei.length} inviti`}`),
        h('button', { onclick: () => { scelti.clear(); for (const c of tab.querySelectorAll('input[type=checkbox]')) c.checked = false; aggiorna(); } }, 'Deseleziona')));
  };
  const filtra = (k) => {
    stato.filtroOperatori = k;
    for (const r of tab.tBodies[0].rows) {
      const o = stato.operatori.find((x) => x.id === Number(r.dataset.id));
      r.dataset.nascosto = o && gruppiFiltro[k](o) ? '0' : '1';
    }
    applicaRicerca();
  };
  stato.dopoRicerca = aggiorna;

  const righe = stato.operatori.map((o) => {
    const s = statoAccesso(o);
    const cb = s === 'da_invitare' || s === 'invitato'
      ? h('input', { type: 'checkbox', 'aria-label': `Seleziona ${o.nome}`, onclick: (e) => e.stopPropagation(), onchange: () => { cb.checked ? scelti.add(o.id) : scelti.delete(o.id); aggiorna(); } })
      : null;
    const azione = s === 'da_invitare'
      ? h('button', { type: 'button', class: 'primario', onclick: (e) => { e.stopPropagation(); creaInviti([o]); } }, 'Crea invito')
      : s === 'attivo' ? h('span', { class: 'muto', 'aria-hidden': 'true' }, '›')
        : h('button', { type: 'button', onclick: async (e) => {
          e.stopPropagation();
          if (await conferma(`Creare un nuovo invito per ${o.nome}? Quello precedente smette di valere.`)) creaInviti([o]);
        } }, 'Nuovo invito');
    const tr = h('tr', { 'data-id': o.id, tabindex: '0', onclick: () => schedaOperatore(o, tr), onkeydown: (e) => { if (e.key === 'Enter' && e.target === tr) schedaOperatore(o, tr); } },
      h('td', { class: 'sel' }, cb),
      h('td', { 'data-v': o.nome }, h('div', { class: 'cella-operatore' }, avatar(o.nome), h('div', null, h('div', { class: 'nome-op' }, o.nome), h('div', { class: 'codice-op' }, o.codice)))),
      h('td', { class: 'num stretta-nascondi', 'data-v': String(o.posizione ?? 999).padStart(5, '0') }, o.posizione ?? '',
        inDoppia.has(o.id) ? h('span', { class: 'badge attesa', title: 'Un altro operatore ha la stessa posizione' }, 'doppia') : null),
      h('td', { 'data-v': s }, pillAccesso(o)),
      h('td', { class: 'stretta-nascondi' }, assenteOggi.has(o.id) ? h('span', { class: 'badge no' }, 'Assente oggi') : h('span', { class: 'muto' }, 'In servizio')),
      h('td', { class: 'azione' }, azione));
    tr.dataset.nascosto = gruppiFiltro[stato.filtroOperatori](o) ? '0' : '1';
    return tr;
  });
  const tutti = h('input', { type: 'checkbox', 'aria-label': 'Seleziona tutti quelli visibili da invitare', onchange: () => {
    for (const r of tab.tBodies[0].rows) {
      const c = r.querySelector('input[type=checkbox]');
      if (r.hidden || !c) continue;
      c.checked = tutti.checked;
      if (tutti.checked) scelti.add(Number(r.dataset.id)); else scelti.delete(Number(r.dataset.id));
    }
    aggiorna();
  } });
  const tab = tabella([{ t: '', nosort: true }, 'Operatore', { t: 'Pos.', num: true, cls: 'stretta-nascondi' }, 'Accesso', { t: 'Oggi', cls: 'stretta-nascondi' }, { t: '', nosort: true }], righe);
  tab.classList.add('tabella-operatori');
  tab.tHead.rows[0].cells[0].append(tutti);

  const sintesi = [`${tot} operatori`, `${numero('attivo')} con accesso`, numero('da_invitare') ? `${numero('da_invitare')} da invitare` : null, numero('invito') ? `${numero('invito')} con invito in attesa` : null].filter(Boolean).join(' · ');
  if (!tot) {
    aggiungi(el, h('div', { class: 'vuoto' }, h('strong', null, 'Non c\'è ancora nessun operatore'), h('p', null, 'Aggiungi il primo: servono solo nome e codice. Poi crei l\'invito e lo consegni.'),
      h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: nuovoOperatore }, '+ Nuovo operatore'), h('button', { onclick: piuOperatori }, '+ Più operatori insieme'))), riquadroInattivi);
    return;
  }
  aggiungi(el,
    h('div', { class: 'testa-operatori' },
      h('div', { class: 'sintesi' }, sintesi),
      h('div', { class: 'riga' }, h('button', { onclick: piuOperatori }, '+ Più operatori insieme'), h('button', { class: 'primario', onclick: nuovoOperatore }, '+ Nuovo operatore'))),
    h('details', { class: 'passi', open: numero('attivo') === 0 },
      h('summary', null, 'Come far entrare un nuovo operatore, in 3 passi'),
      h('ol', { class: 'lista-passi' },
        h('li', null, h('b', null, 'Aggiungi'), h('span', null, 'Clicca «+ Nuovo operatore»: bastano nome e codice.')),
        h('li', null, h('b', null, 'Crea l\'invito'), h('span', null, 'Ottieni un codice monouso, valido 7 giorni.')),
        h('li', null, h('b', null, 'Consegnalo'), h('span', null, 'Copia il messaggio e invialo: l\'operatore si registra e sceglie la sua password.')))),
    doppie.length ? h('div', { class: 'allerta' }, h('div', { class: 'testa-allerta' },
      h('strong', null, `Attenzione: ${doppie.length === 1 ? 'due operatori hanno' : 'alcuni operatori hanno'} la stessa posizione`),
      h('span', { class: 'aiuto' }, 'La posizione decide l\'ordine nelle liste e nell\'Excel: conviene che sia diversa per ognuno.')),
    ...doppie.map(([p, l]) => h('div', { class: 'voce' }, h('span', null, `Posizione ${p}: `, h('b', null, l.map((o) => o.nome).join(', '))),
      h('span', { class: 'riga' }, l.map((o) => h('button', { onclick: () => schedaOperatore(o, tab.querySelector(`tr[data-id="${o.id}"]`)) }, `Correggi ${o.nome}`)))))) : null,
    h('div', { class: 'filtri', role: 'group', 'aria-label': 'Mostra solo' },
      Object.keys(nomiFiltro).filter((k) => k === 'tutti' || numero(k)).map((k) => h('button', { type: 'button', class: 'filtro', 'data-k': k, 'aria-pressed': String(k === stato.filtroOperatori), onclick: () => filtra(k) },
        nomiFiltro[k], h('span', { class: 'n' }, numero(k))))),
    tab, piede, riquadroInattivi, barraSelezione);
  aggiorna();
}

// aggiungere tanti operatori in una volta: un nome per riga (codice e posizione si propongono da soli)
function piuOperatori() {
  const area = h('textarea', { id: 'po-nomi', rows: 12, placeholder: 'Un nome per riga, per esempio:\nMario Rossi\nAnna Bianchi\nLuca Verdi', 'aria-label': 'Nomi degli operatori, uno per riga' });
  const pos = h('input', { id: 'po-pos', type: 'checkbox', checked: true });
  const crea = async () => {
    const nomi = area.value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!nomi.length) { messaggio('Scrivi almeno un nome', true); return; }
    if (nomi.length > 60) { messaggio('Al massimo 60 nomi alla volta', true); return; }
    let ultima = Math.max(0, ...stato.operatori.map((o) => o.posizione ?? 0));
    const esiti = { ok: [], errori: [] };
    for (const nome of nomi) {
      const base = suggerisciCodice(nome);
      let fatto = false;
      for (let k = 0; k < 8 && !fatto; k++) {
        try {
          await api('POST', '/api/operatori', { nome, codice: k ? `${base.slice(0, 17)}${k + 1}` : base, posizione: pos.checked ? ultima + 1 : undefined });
          esiti.ok.push(nome); fatto = true; if (pos.checked) ultima += 1;
        } catch (e) {
          if (e.codice !== 'CODICE_USATO') { esiti.errori.push(`${nome}: ${e.message}`); fatto = true; }
        }
      }
      if (!fatto) esiti.errori.push(`${nome}: non trovo un codice libero`);
    }
    chiudiCassetto();
    messaggio(`Creati ${esiti.ok.length} operatori${esiti.errori.length ? `, ${esiti.errori.length} non creati` : ''}`, esiti.errori.length > 0);
    await vistaAdmin();
    if (esiti.errori.length) { const d = dialogo('Alcuni nomi non sono stati creati', h('ul', null, esiti.errori.map((x) => h('li', null, x))), h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Chiudi'))); }
  };
  apriCassetto('Più operatori insieme',
    h('p', { class: 'aiuto' }, 'Scrivi un nome per riga. Il codice di accesso si propone da solo dal nome (mrossi, abianchi…) e l\'invito lo crei dopo, dalla lista.'),
    h('label', { for: 'po-nomi' }, 'Nomi (uno per riga)'), area,
    h('label', { class: 'check', for: 'po-pos' }, pos, ' Dai le posizioni 1, 2, 3… in ordine (servono per l\'Excel)'),
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: crea }, 'Crea gli operatori'), h('button', { type: 'button', onclick: chiudiCassetto }, 'Annulla')));
  area.focus();
}

// scheda laterale di un operatore: dati, accesso e prossime assenze
async function schedaOperatore(o, tr) {
  document.querySelectorAll('tr.scelta').forEach((r) => r.classList.remove('scelta'));
  tr?.classList.add('scelta');
  const s = statoAccesso(o);
  const nome = h('input', { id: 'so-nome', value: o.nome, maxlength: 80, required: true });
  const codice = h('input', { id: 'so-codice', value: o.codice, maxlength: 20, disabled: Boolean(o.registrato) });
  const pos = h('input', { id: 'so-pos', type: 'number', min: 1, value: o.posizione ?? '' });
  const rot = h('input', { id: 'so-rot', type: 'checkbox', checked: Boolean(o.in_rotazione) });
  const assenze = (await api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 60)}`).catch(() => [])).filter((x) => x.operatore_id === o.id);
  const spiega = {
    da_invitare: 'Non ha ancora un accesso. Crea un invito: ottieni un codice monouso da consegnare (vale 7 giorni).',
    invitato: `Invito creato e non ancora usato: scade il ${o.invito_scade ? scadenzaTxt(o.invito_scade) : ''}. Il codice si vede solo alla creazione: se l'hai perso, creane uno nuovo (il precedente smette di valere).`,
    attivo: 'Ha l\'accesso. Se ha dimenticato la password crea un nuovo invito: con il codice ne sceglie una nuova e le sue sessioni aperte si chiudono.',
    reimposta: `Nuova password in corso: l'invito scade il ${o.invito_scade ? scadenzaTxt(o.invito_scade) : ''}. Fino ad allora vale ancora la vecchia password.`,
  }[s];
  const bottoneAccesso = h('button', { type: 'button', class: s === 'da_invitare' ? 'primario' : '', onclick: async () => {
    if (s === 'attivo' && !(await conferma(`Creare un nuovo invito per ${o.nome}? Con il codice sceglierà una nuova password; quando lo usa, la vecchia smette di valere e le sue sessioni vengono chiuse.`))) return;
    if (s === 'invitato' && !(await conferma(`Creare un nuovo invito per ${o.nome}? Quello precedente smette di valere.`))) return;
    creaInviti([o]);
  } }, s === 'da_invitare' ? 'Crea invito' : s === 'attivo' ? 'Reimposta accesso' : 'Nuovo invito');
  apriCassetto(o.nome,
    h('div', { class: 'scheda-op-testa' }, avatar(o.nome), h('div', null, h('b', null, o.nome), h('div', { class: 'muto' }, `codice ${o.codice}`)), pillAccesso(o)),
    h('form', { class: 'blocco-cassetto', onsubmit: async (ev) => {
      ev.preventDefault();
      const r = await prova(() => api('PUT', `/api/operatori/${o.id}`, { nome: nome.value, codice: codice.value, posizione: pos.value ? Number(pos.value) : null, in_rotazione: rot.checked }));
      if (r) { messaggio('Operatore aggiornato'); vistaAdmin(); }
    } },
    h('h4', null, 'Dati'),
    h('label', { for: 'so-nome' }, 'Nome e cognome'), nome,
    h('label', { for: 'so-codice' }, o.registrato ? 'Codice utente (bloccato dopo la registrazione)' : 'Codice utente'), codice,
    h('label', { for: 'so-pos' }, 'Posizione nell\'Excel'), pos,
    h('label', { class: 'check', for: 'so-rot' }, rot, ' Partecipa alla rotazione dei cicli'),
    h('div', { class: 'aiuto' }, 'Se la togli, i suoi incarichi di verde, linea rossa e reception restano dove sono quando fai ruotare il ciclo.'),
    h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Salva'))),
    h('section', { class: 'blocco-cassetto' }, h('h4', null, 'Accesso'), h('p', { class: 'aiuto' }, spiega), h('div', { class: 'riga' }, bottoneAccesso)),
    h('section', { class: 'blocco-cassetto' }, h('h4', null, 'Non lavora più qui?'),
      h('p', { class: 'aiuto' }, 'Disattivandolo non viene cancellato niente: non può più entrare e sparisce da griglia, proposte e rotazione, ma lo storico resta. Lo puoi riattivare quando vuoi.'),
      h('div', { class: 'riga' }, h('button', { type: 'button', class: 'pericolo', onclick: async () => {
        const testoIncarichi = o.incarichi ? ` Ha ${o.incarichi} ${o.incarichi === 1 ? 'incarico' : 'incarichi'} nelle settimane tipo: dopo la disattivazione non compaiono più nella griglia, quindi conviene assegnarli prima a qualcun altro.` : '';
        if (!(await conferma(`Disattivi ${o.nome}?${testoIncarichi} Le sue richieste di assenza in attesa vengono chiuse e le sostituzioni future che doveva fare tornano da decidere.`))) return;
        const r = await prova(() => api('POST', `/api/operatori/${o.id}/attivo`, { attivo: false }));
        if (!r) return;
        chiudiCassetto();
        messaggio(`${o.nome} è stato disattivato`);
        mostraDecisioniTolte(r.decisioni_tolte, 'disattivato');
        vistaAdmin();
      } }, 'Disattiva operatore'))),
    h('section', { class: 'blocco-cassetto' }, h('h4', null, 'Assenze nei prossimi 60 giorni'),
      assenze.length ? h('ul', { class: 'lista-semplice' }, assenze.slice(0, 8).map((x) => h('li', null, `${dataLunga(x.data)} · ${QUANDO_BREVE[x.tipo].toLowerCase()} `,
        x.stato === 'in_attesa_admin' ? h('span', { class: 'badge attesa' }, 'da approvare') : null)),
      assenze.length > 8 ? h('li', { class: 'muto' }, `… e altre ${assenze.length - 8}`) : null)
        : h('p', { class: 'aiuto' }, 'Nessuna assenza segnata.')));
  nome.focus();
}

// impostazioni
const persone = (x) => (x === 1 ? 'persona' : 'persone');
const turni = (x) => (x === 1 ? 'turno' : 'turni');
const GRUPPI_IMPOSTAZIONI = [
  { gruppo: 'Assenze', spiega: 'Quando un operatore può segnarsi assente da solo e quando invece deve chiedere a te.', voci: [
    { k: 'massimale_assenti', breve: 'Massimo di assenti', titolo: 'Massimo di persone assenti nella stessa fascia', unita: persone, passo: 1, min: 0, max: 50, intero: true,
      descr: 'Mattina e pomeriggio si contano separatamente; chi è assente tutto il giorno conta in tutte e due. Raggiunto il massimo, l\'operatore non può più segnarsi assente da solo: la richiesta arriva a te in «Assenze e richieste» e decidi tu.' },
  ] },
  { gruppo: 'Numero verde', spiega: 'Il limite che il programma rispetta quando divide le ore di verde.', voci: [
    { k: 'tetto_ore_verde', breve: 'Ore di verde a testa', titolo: 'Massimo di ore di numero verde a testa in una settimana', unita: () => 'ore', passo: 0.5, min: 0.5, max: 40,
      descr: 'Quando qualcuno è assente, il programma divide le sue ore di verde tra i presenti senza superare questo limite. Se nella griglia lo superi, ti chiede conferma prima di salvare.' },
    { k: 'ore_minime_verde', breve: 'Ore minime a persona', titolo: 'Pezzo di verde per chi sostituisce: queste ore, o il doppio', unita: () => 'ore', passo: 0.5, min: 0.5, max: 40,
      descr: 'Chi sostituisce un assente prende un pezzo di verde di queste ore o del doppio, mai altro. Con 1,5: pezzi da 1,5 o da 3 ore (se chi è assente faceva 3 ore, una persona ne prende 1,5 e un\'altra 1,5, non mezz\'ora a sei persone). Le ore che non fanno un pezzo intero, per esempio la mezz\'ora di 2 ore, le decidi tu. La linea rossa non si divide mai: va con le sue ore a una persona sola.' },
  ] },
  { gruppo: 'Quanto coprire in ogni settimana', spiega: 'Servono come controllo: il programma confronta ogni settimana tipo della griglia con questi numeri e ti segnala le differenze. Clicca una settimana per aprirla nella griglia.', voci: [
    { k: 'ore_verde_settimanali', breve: 'Ore di verde a settimana', titolo: 'Ore di numero verde in una settimana (tutto l\'ufficio)', unita: () => 'ore', passo: 0.5, min: 0, max: 200, conta: 'verde',
      descr: 'La somma delle ore di verde di tutti gli operatori, comprese quelle con la linea rossa.' },
    { k: 'rosso_settimanali', breve: 'Linee rosse a settimana', titolo: 'Linee rosse in una settimana', unita: turni, passo: 1, min: 0, max: 50, intero: true, conta: 'rosso',
      descr: 'Quante celle «verde + linea rossa» (VR) ci devono essere in una settimana tipo. Con 5 c\'è una linea rossa ogni mattina e il programma ti segnala le mattine che ne sono senza.' },
    { k: 'reception_settimanali', breve: 'Reception a settimana', titolo: 'Reception in una settimana', unita: turni, passo: 1, min: 0, max: 50, intero: true, conta: 'reception',
      descr: 'Quante celle di reception (REC) ci devono essere in una settimana tipo.' },
  ] },
  { gruppo: 'Ciclo delle 3 settimane', spiega: 'Le settimane tipo si ripetono sempre nello stesso ordine: 1, 2, 3 e poi di nuovo 1.', voci: [
    { k: 'ancora_ciclo', breve: 'Inizio del ciclo', titolo: 'Lunedì da cui parte la settimana tipo 1', data: true,
      descr: 'Cambiala solo se in ufficio il ciclo riparte da capo: cambia quale settimana tipo vale per ogni giorno.' },
  ] },
];
const VOCI_IMPOSTAZIONI = GRUPPI_IMPOSTAZIONI.flatMap((g) => g.voci);
const valoreTxt = (v, x) => (v.data ? fmt(x) : `${numIt(x)} ${v.unita(x)}`);
function erroreImpostazione(v, x) {
  if (v.data) return !isoValida(x) ? 'Scegli una data' : giornoDi(x) !== 0 ? 'Deve essere un lunedì' : '';
  if (!Number.isFinite(x)) return 'Scrivi un numero positivo, senza lettere né segni (per esempio 3)';
  if (v.intero && !Number.isInteger(x)) return 'Serve un numero intero, senza virgola';
  if (!v.intero && !mezzeOre(x)) return 'Usa le mezz\'ore (per esempio 2,5)';
  if (x < v.min || x > v.max) return `Deve essere tra ${numIt(v.min)} e ${numIt(v.max)}`;
  return '';
}

async function sImpostazioni(el) {
  el.classList.add('piatto');
  const salvato = { ...stato.imp };
  const valori = { ...stato.imp };
  const note = {}; // spiegazioni provvisorie, per esempio la data spostata al lunedì
  const [griglie, assenze, registro] = await Promise.all([
    Promise.all([1, 2, 3].map((n) => api('GET', `/api/griglia/${n}`).catch(() => []))),
    api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 60)}`).catch(() => []),
    api('GET', '/api/registro').catch(() => []),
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

  const effetti = {
    massimale_assenti: (x) => {
      const regola = x === 0 ? 'Con 0 nessuno può segnarsi assente da solo: ogni richiesta arriva a te.'
        : `Con ${x}: quando in una fascia ci sono già ${x} ${x === 1 ? 'assente' : 'assenti'}, dalla ${x + 1}ª persona in poi la richiesta arriva a te.`;
      const oltre = fasce.filter((y) => y.n > x);
      if (oltre.length) {
        return ['warn', `${regola} Attenzione: nei prossimi 2 mesi ${oltre.length === 1 ? 'c\'è già 1 fascia' : `ci sono già ${oltre.length} fasce`} con più di ${x} ${x === 1 ? 'assente' : 'assenti'} (per esempio ${quando(oltre[0])}: ${oltre[0].n}). Quelle assenze restano valide.`];
      }
      const piena = fasce.length ? `Nei prossimi 2 mesi la fascia più piena ha ${fasce[0].n} ${fasce[0].n === 1 ? 'assente' : 'assenti'} (${quando(fasce[0])}).` : 'Nei prossimi 2 mesi non ci sono assenze segnate.';
      return ['ok', `${regola} ${piena} Operatori attivi: ${stato.operatori.length}.`];
    },
    tetto_ore_verde: (x) => {
      const oltre = oreTesta.filter((y) => y.ore > x).sort((a, b) => b.ore - a.ore);
      if (!oltre.length) return ['ok', `✓ Nella griglia nessuno supera ${numIt(x)} h in nessuna settimana tipo${maxTesta ? ` (il massimo oggi è ${numIt(maxTesta)} h)` : ''}.`];
      const nomi = oltre.slice(0, 4).map((y) => `${nomeDi(y.id)} ${numIt(y.ore)} h nella settimana ${y.settimana}`).join(', ');
      return ['warn', `Nella griglia ${oltre.length === 1 ? '1 caso supera' : `${oltre.length} casi superano`} ${numIt(x)} h: ${nomi}${oltre.length > 4 ? ` e altri ${oltre.length - 4}` : ''}. La griglia non cambia da sola: il limite vale per le prossime modifiche e per dividere le ore di chi è assente.`];
    },
    ore_minime_verde: (x) => {
      // un esempio con 3 ore da coprire, come lo calcola il programma: pezzi interi da x ore, quello che avanza resta da decidere
      const pezzi = Math.floor(6 / Math.round(x * 2));
      const avanzo = (6 - pezzi * Math.round(x * 2)) / 2;
      const esempio = pezzi ? `3 h diventano ${pezzi} ${pezzi === 1 ? 'pezzo' : 'pezzi'} da ${numIt(x)} h${avanzo ? ` e ${numIt(avanzo)} h che scegli tu` : ''}` : '3 h non fanno nemmeno un pezzo, le scegli tu';
      const regola = `Con ${numIt(x)} h i pezzi sono da ${numIt(x)} h o da ${numIt(x * 2)} h.`;
      if (x > salvato.tetto_ore_verde) return ['warn', `${regola} ${esempio}. Attenzione: un pezzo è più grande del tetto di ${numIt(salvato.tetto_ore_verde)} h a testa, quindi le ore andrebbero quasi sempre oltre il tetto.`];
      return ['ok', `${regola} Esempio: ${esempio}.`];
    },
    ancora_ciclo: (x) => {
      const lun = lunedi(oggi());
      const ora = tipoSettimana(lun, salvato.ancora_ciclo), dopo = tipoSettimana(lun, x);
      const chips = h('div', { class: 'chips' }, [-1, 0, 1, 2, 3, 4].map((k) => piu(lun, 7 * k)).map((s) => h('span', { class: `chip${s === lun ? ' attuale' : ''}` },
        `dal ${fmt(s).slice(0, 5)}: settimana ${tipoSettimana(s, x)}${s === lun ? ' (questa)' : ''}`)));
      if (x === salvato.ancora_ciclo) return ['ok', [h('div', null, `Questa settimana (dal ${fmt(lun)}) è la settimana tipo ${ora}. Così vanno le prossime:`), chips]];
      return ['warn', [h('div', null, ora === dopo ? `Questa settimana resta la settimana tipo ${dopo}.`
        : `Attenzione: questa settimana diventerebbe la settimana tipo ${dopo} (ora è la ${ora}). Cambia quale griglia vale per ogni giorno, anche per le sostituzioni già decise.`), chips]];
    },
  };
  // obiettivi settimanali: li confronto con le tre settimane tipo della griglia
  const controlloSettimane = (v, x) => {
    const u = v.conta === 'verde' ? ' h' : '';
    const diff = (t) => Math.round((t[v.conta] - x) * 2) / 2;
    const diverse = totali.filter((t) => diff(t) !== 0).length;
    return [diverse ? 'warn' : 'ok', [
      h('div', null, diverse ? `${diverse === 1 ? '1 settimana tipo non corrisponde' : `${diverse} settimane tipo non corrispondono`}: controlla la griglia.` : '✓ Tutte e tre le settimane tipo della griglia corrispondono.'),
      h('div', { class: 'chips' }, totali.map((t, i) => {
        const d = diff(t);
        return h('button', { type: 'button', class: `chip ${d === 0 ? 'ok' : 'warn'}`, title: 'Apri questa settimana nella griglia',
          onclick: () => { settimanaGriglia = i + 1; stato.cambiamenti = false; apri('griglia'); } },
        `Settimana ${i + 1}: ${numIt(t[v.conta])}${u}`, d === 0 ? ' ✓' : ` (${numIt(Math.abs(d))}${u} ${d > 0 ? 'in più' : 'in meno'})`);
      })),
    ]];
  };

  const aggiornatori = [];
  const voce = (v) => {
    const id = `imp-${v.k}`;
    const errore = h('div', { class: 'errore-campo', role: 'alert' });
    const effetto = h('div', { class: 'effetto', 'aria-live': 'polite' });
    const prima = h('div', { class: 'salvato' });
    const unita = h('span', { class: 'unita' });
    let controllo;
    if (v.data) {
      const input = h('input', { id, type: 'date', value: valori[v.k] });
      input.addEventListener('change', () => {
        let x = input.value;
        delete note[v.k];
        if (isoValida(x) && giornoDi(x) !== 0) { note[v.k] = `Hai scelto ${dataFrase(x)}: uso il lunedì di quella settimana, ${dataFrase(lunedi(x))}.`; x = lunedi(x); input.value = x; }
        valori[v.k] = x; aggiorna();
      });
      controllo = h('div', { class: 'controllo' }, input);
    } else {
      const input = h('input', { id, class: 'num', inputmode: v.intero ? 'numeric' : 'decimal', autocomplete: 'off', value: numIt(valori[v.k]) });
      input.addEventListener('input', () => { valori[v.k] = leggiNumero(input.value); aggiorna(); });
      input.addEventListener('blur', () => { if (Number.isFinite(valori[v.k])) input.value = numIt(valori[v.k]); });
      const passo = (d) => () => {
        const x = Number.isFinite(valori[v.k]) ? valori[v.k] : salvato[v.k];
        valori[v.k] = Math.min(v.max, Math.max(v.min, v.intero ? Math.round(x) + d : Math.round((x + d) * 2) / 2));
        input.value = numIt(valori[v.k]); aggiorna();
      };
      controllo = h('div', { class: 'controllo' },
        h('button', { type: 'button', class: 'passo', title: 'Diminuisci', 'aria-label': `Diminuisci: ${v.breve}`, onclick: passo(-v.passo) }, '−'), input,
        h('button', { type: 'button', class: 'passo', title: 'Aumenta', 'aria-label': `Aumenta: ${v.breve}`, onclick: passo(v.passo) }, '+'), unita);
    }
    const el = h('div', { class: 'voce-imp' },
      h('div', { class: 'testo-imp' }, h('label', { class: 'titolo-imp', for: id }, v.titolo), h('div', { class: 'descr-imp' }, v.descr), effetto),
      h('div', { class: 'lato-imp' }, controllo, prima, errore));
    aggiornatori.push(() => {
      const x = valori[v.k];
      const err = erroreImpostazione(v, x);
      const cambiata = x !== salvato[v.k];
      errore.textContent = err;
      el.classList.toggle('errata', Boolean(err));
      el.classList.toggle('cambiata', cambiata);
      prima.textContent = cambiata ? `Valore salvato: ${valoreTxt(v, salvato[v.k])}` : '';
      if (!v.data) unita.textContent = v.unita(Number.isFinite(x) ? x : salvato[v.k]);
      if (err) { effetto.className = 'effetto'; effetto.replaceChildren('Correggi il valore per vedere che effetto ha.'); return; }
      const [classe, contenuto] = v.conta ? controlloSettimane(v, x) : effetti[v.k](x);
      effetto.className = `effetto ${classe}`;
      effetto.replaceChildren(...(note[v.k] ? [h('div', { class: 'nota' }, note[v.k])] : []), ...[contenuto].flat());
    });
    return el;
  };

  const modifiche = () => VOCI_IMPOSTAZIONI.filter((v) => valori[v.k] !== salvato[v.k]);
  const errate = () => VOCI_IMPOSTAZIONI.filter((v) => erroreImpostazione(v, valori[v.k]));
  const testoBarra = h('div', { class: 'testo-barra', 'aria-live': 'polite' });
  const btnSalva = h('button', { type: 'button', class: 'primario', onclick: () => salva() }, 'Salva modifiche');
  const btnAnnulla = h('button', { type: 'button', onclick: () => { stato.nonSalvato = null; vistaAdmin(); } }, 'Annulla modifiche');
  const barra = h('div', { class: 'barra-salva' }, testoBarra, h('div', { class: 'riga' }, btnAnnulla, btnSalva));
  function aggiorna() {
    for (const f of aggiornatori) f();
    const m = modifiche(), e = errate();
    barra.classList.toggle('attiva', m.length > 0);
    btnSalva.disabled = !m.length || e.length > 0;
    btnAnnulla.disabled = !m.length;
    testoBarra.replaceChildren(e.length
      ? h('span', { class: 'err' }, `Correggi ${e.length === 1 ? 'il valore segnato' : 'i valori segnati'} in rosso prima di salvare.`)
      : m.length
        ? h('span', null, h('b', null, `${m.length} ${m.length === 1 ? 'modifica' : 'modifiche'} da salvare: `), m.map((v) => `${v.breve} ${valoreTxt(v, salvato[v.k])} → ${valoreTxt(v, valori[v.k])}`).join(' · '))
        : h('span', { class: 'muto' }, 'Nessuna modifica da salvare.'));
  }
  async function salva() {
    const m = modifiche();
    if (!m.length || errate().length) return;
    if (m.some((v) => v.k === 'ancora_ciclo')) {
      const lun = lunedi(oggi());
      const ok = await conferma(`Cambi l'inizio del ciclo dal ${fmt(salvato.ancora_ciclo)} al ${fmt(valori.ancora_ciclo)}: questa settimana diventerà la settimana tipo ${tipoSettimana(lun, valori.ancora_ciclo)} (ora è la ${tipoSettimana(lun, salvato.ancora_ciclo)}). Vuoi continuare?`);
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
  const chiusure = await api('GET', `/api/chiusure?da=${oggi()}&a=${piu(oggi(), 365)}`).catch(() => []);
  el.append(
    h('div', { class: 'guida' }, h('strong', null, 'Come funziona: '),
      'cambia un valore con i pulsanti − e + oppure scrivendolo. Sotto ogni voce vedi subito che effetto ha. Non cambia niente finché non premi «Salva modifiche» in fondo alla pagina.'),
    ...GRUPPI_IMPOSTAZIONI.map((g) => h('section', { class: 'gruppo-imp' },
      h('header', { class: 'testa-gruppo' }, h('h3', null, g.gruppo), h('p', null, g.spiega)),
      g.voci.map(voce))),
    pannelloChiusure(chiusure),
    pannelloSalvataggio(),
    h('div', { class: 'piede' },
      ultima ? `Ultima modifica: ${quandoTs(ultima.ts)}${ultima.login ? ` (${ultima.login})` : ''}. ` : '',
      'Ogni modifica resta nel ', h('button', { type: 'button', class: 'link', onclick: () => apri('registro') }, 'Registro modifiche'), '.'),
    barra);
  stato.nonSalvato = () => modifiche().length > 0;
  aggiorna();
}

// finestra che chiede di scrivere una frase prima di un'operazione che cambia molti dati. Risolve true solo se la frase è giusta
function dialogoFrase({ titolo, corpo, frase, ok }) {
  return new Promise((risolvi) => {
    const campo = h('input', { id: 'frase', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Scrivi ${frase}` });
    const btn = h('button', { class: 'pericolo', disabled: true }, ok);
    campo.addEventListener('input', () => { btn.disabled = campo.value !== frase; });
    const d = h('dialog', { class: 'dialogo-frase' }, h('form', { method: 'dialog', onsubmit: (ev) => { ev.preventDefault(); if (campo.value === frase) { risolvi(true); d.close(); } } },
      h('h3', null, titolo), corpo,
      h('label', { for: 'frase' }, 'Per confermare scrivi ', h('b', null, frase)), campo,
      h('div', { class: 'riga' }, btn, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
    d.addEventListener('close', () => { risolvi(false); d.remove(); });
    mostraModale(d); campo.focus();
  });
}

// dopo aver cambiato tutto: ricarico quello che la pagina tiene in memoria
async function dopoCambioDati(testoMessaggio, copia) {
  storiaGriglia.length = 0;
  stato.voceScelta = null; stato.cambiamenti = false;
  await caricaChiusure();
  messaggio(`${testoMessaggio}${copia?.length ? ` Prima ho salvato una copia di sicurezza in backup/ (${copia[0]}).` : ''}`, false, 12000);
  vistaAdmin();
}

// salva tutto quello che serve in un file (niente password né accessi)
async function salvaConfigurazioneFile() {
  const file = await prova(() => api('GET', '/api/configurazione'));
  if (!file) return;
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' })), download: `turni-configurazione-${oggi()}.json` });
  document.body.append(a); a.click(); a.remove();
  messaggio('Configurazione salvata nel file. Dentro ci sono nomi e motivi delle assenze: conservalo in un posto sicuro.', false, 9000);
}

async function togliTutto() {
  const salva = h('input', { type: 'checkbox', id: 'sv-imp' });
  const ok = await dialogoFrase({ titolo: 'Togliere tutto?', frase: 'TOGLI TUTTO', ok: 'Togli tutto',
    corpo: h('div', null,
      h('p', null, h('b', null, 'Vengono tolti: '), 'operatori (e i loro accessi), griglia, assenze e richieste, decisioni e sostituzioni, conteggi della rotazione, giorni di chiusura.'),
      h('p', null, h('b', null, 'Restano: '), 'il tuo accesso di coordinatrice, le impostazioni (a meno che spunti la casella) e il Registro modifiche, che non si può cancellare.'),
      h('label', { class: 'check', for: 'sv-imp' }, salva, ' Riporta anche le impostazioni ai valori iniziali'),
      h('p', { class: 'aiuto' }, 'Prima di togliere salvo una copia automatica in backup/, che puoi rimettere con «Ripristina da file». Se vuoi tenerne una anche tu, premi prima «Salva configurazione».')) });
  if (!ok) return;
  const r = await prova(() => api('POST', '/api/configurazione/svuota', { conferma: 'TOGLI TUTTO', impostazioni: salva.checked }));
  if (r) await dopoCambioDati('Fatto: è tutto vuoto.', r.copia);
}

// ripristina da un file salvato: prima mostro cosa c'è dentro e cosa cambierebbe
async function ripristinaDaFile(ev) {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) { messaggio('Il file è troppo grande per essere una configurazione salvata da qui', true); return; }
  let file;
  try { file = JSON.parse(await f.text()); } catch { messaggio('Questo file non è una configurazione salvata da qui', true); return; }
  const a = await prova(() => api('POST', '/api/configurazione/anteprima', { file }));
  if (!a) return;
  const riga = (c) => `${c.operatori} operatori, ${c.incarichi} incarichi, ${c.assenze} assenze, ${c.decisioni} decisioni, ${c.chiusure} chiusure`;
  const ok = await dialogoFrase({ titolo: `Ripristinare la configurazione del ${quandoTs(a.salvato_il)}?`, frase: 'RIPRISTINA', ok: 'Ripristina',
    corpo: h('div', null,
      h('p', null, h('b', null, 'Nel file: '), riga(a.nel_file), '.'),
      h('p', null, h('b', null, 'Adesso: '), riga(a.ora), '.'),
      h('p', null, 'Tutto quello che c\'è adesso (operatori, griglia, assenze, decisioni, impostazioni, chiusure) viene sostituito con il contenuto del file.'),
      a.operatori_che_spariscono.length ? h('p', { class: 'allerta' }, h('b', null, 'Spariscono: '), a.operatori_che_spariscono.slice(0, 8).join(', '), a.operatori_che_spariscono.length > 8 ? ` e altri ${a.operatori_che_spariscono.length - 8}` : '', '.') : null,
      a.account_che_restano + a.account_che_si_perdono ? h('p', null, `Accessi degli operatori: ${a.account_che_restano} restano uguali`, a.account_che_si_perdono ? `, ${a.account_che_si_perdono} vanno invitati di nuovo.` : '.') : null,
      h('p', { class: 'aiuto' }, 'Prima di ripristinare salvo una copia automatica di quello che c\'è adesso in backup/.')) });
  if (!ok) return;
  const r = await prova(() => api('POST', '/api/configurazione/ripristina', { file, conferma: 'RIPRISTINA' }));
  if (r) await dopoCambioDati('Fatto: configurazione ripristinata.', r.copia);
}

function pannelloSalvataggio() {
  return h('section', { class: 'gruppo-imp salvataggio' },
    h('header', { class: 'testa-gruppo' }, h('h3', null, 'Salva e ripristina'),
      h('p', null, 'Salva la configurazione in un file (operatori, griglia, assenze, decisioni, impostazioni, chiusure). Se poi togli tutto, o sbagli, rimetti il file con «Ripristina da file» e torna com\'era. Nel file non ci sono password né accessi.')),
    h('div', { class: 'riga azioni-salvataggio' },
      h('button', { class: 'primario', onclick: salvaConfigurazioneFile }, 'Salva configurazione'),
      h('label', { class: 'file-bottone' }, 'Ripristina da file…', h('input', { type: 'file', accept: '.json,application/json', onchange: ripristinaDaFile })),
      h('button', { class: 'pericolo', onclick: togliTutto }, 'Togli tutto')));
}

// giorni di chiusura: le feste nazionali ci sono già, qui si aggiungono ponti e feste del paese
function pannelloChiusure(elenco) {
  const data = h('input', { id: 'ch-data', type: 'date', min: oggi() });
  const motivo = h('input', { id: 'ch-motivo', maxlength: 80, autocomplete: 'off', placeholder: 'es. Ponte, festa del patrono' });
  const aggiungiChiusura = async () => {
    if (!isoValida(data.value)) { messaggio('Scegli il giorno', true); return; }
    const r = await prova(() => api('POST', '/api/chiusure', { data: data.value, motivo: motivo.value }));
    if (!r) return;
    messaggio('Chiusura segnata');
    await caricaChiusure();
    mostraDecisioniTolte(r.decisioni_tolte, 'chiusura');
    vistaAdmin();
  };
  const togli = async (c) => {
    if (!(await conferma(`Togli la chiusura di ${dataFrase(c.data)} (${c.motivo})? Quel giorno tornerà lavorativo.`))) return;
    if (await prova(() => api('DELETE', `/api/chiusure/${c.data}`))) { messaggio('Chiusura tolta'); await caricaChiusure(); vistaAdmin(); }
  };
  return h('section', { class: 'gruppo-imp chiusure' },
    h('header', { class: 'testa-gruppo' }, h('h3', null, 'Giorni di chiusura'),
      h('p', null, 'In un giorno di chiusura non ci sono incarichi, non si chiedono assenze e non c\'è niente da coprire. Le feste nazionali ci sono già (anche la Pasquetta, calcolata); qui aggiungi i ponti e le feste del tuo paese.')),
    h('div', { class: 'form-assenza' },
      h('label', { for: 'ch-data' }, 'Giorno', data), h('label', { for: 'ch-motivo' }, 'Motivo', motivo),
      h('button', { class: 'primario', onclick: aggiungiChiusura }, 'Segna la chiusura')),
    h('ul', { class: 'lista-chiusure' }, elenco.map((c) => h('li', null,
      h('span', { class: 'quando' }, dataLunga(c.data)), h('span', { class: 'muto' }, c.motivo),
      c.tipo === 'festivo' ? h('span', { class: 'badge neutro' }, 'festa nazionale') : h('button', { type: 'button', onclick: () => togli(c) }, 'Togli')))));
}

// riepilogo mensile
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
  const r = await prova(() => api('GET', `/api/riepilogo?mese=${mese}`));
  if (!r) return;
  const t = r.totali;
  const colAltro = t.altro > 0;
  const vai = (m) => { stato.meseRiepilogo = m; vistaAdmin(); };
  const questoMese = oggi().slice(0, 7);
  // i motivi delle assenze si stampano solo se lo chiedo
  const motivi = h('input', { type: 'checkbox', id: 'ri-motivi', checked: stato.riepilogoMotivi === true });
  const dettaglio = h('input', { type: 'checkbox', id: 'ri-dettaglio', checked: stato.riepilogoDettaglio !== false });
  const cont = h('div', { class: 'riepilogo' });

  const kpi = (valore, etichetta) => h('div', { class: 'kpi' }, h('div', { class: 'kpi-valore' }, valore), h('div', { class: 'kpi-etichetta' }, etichetta));
  const num = (v) => h('td', { class: 'num', 'data-v': String(v) }, cifra(v));
  const intestazioni = ['Operatore',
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
  'Nessun operatore.');
  const tot = (v) => h('td', { class: 'num' }, cifra(v));
  tab.append(h('tfoot', null, h('tr', null, h('th', null, 'Totale'),
    tot(t.assenza_giorni), tot(t.verde_totale), tot(t.verde_extra), tot(t.rosso), tot(t.reception), tot(t.sportelli), colAltro ? tot(t.altro) : null, tot(t.sostituzioni))));

  // cosa è ancora aperto: i numeri sono affidabili solo a cose decise
  const aperti = [];
  if (r.da_decidere) {
    aperti.push(h('div', { class: 'voce' },
      h('span', null, h('b', null, `${r.da_decidere} ${r.da_decidere === 1 ? 'incarico lasciato da un assente non è ancora deciso' : 'incarichi lasciati da assenti non sono ancora decisi'}`), ': le sostituzioni mancano da questo riepilogo.'),
      h('button', { onclick: () => { stato.dataProposte = r.prima_da_decidere; apri('proposte'); } }, 'Decidi →')));
  }
  if (r.in_attesa) {
    aperti.push(h('div', { class: 'voce' },
      h('span', null, h('b', null, `${r.in_attesa} ${r.in_attesa === 1 ? 'richiesta di assenza aspetta' : 'richieste di assenza aspettano'} la tua risposta`), ` e ${r.in_attesa === 1 ? 'non è contata' : 'non sono contate'}.`),
      h('button', { onclick: () => apri('richieste') }, 'Vai alle richieste')));
  }
  const nota = ['I numeri seguono le settimane tipo di adesso, giorno per giorno, senza i turni delle fasce in cui la persona era assente; si aggiungono le sostituzioni decise. ',
    'Le feste e le chiusure non sono contate, e nemmeno le richieste ancora in attesa.',
    r.da_decidere || r.in_attesa ? ` Attenzione: ${[r.da_decidere ? `${r.da_decidere} ${r.da_decidere === 1 ? 'incarico' : 'incarichi'} da decidere` : '', r.in_attesa ? `${r.in_attesa} ${r.in_attesa === 1 ? 'richiesta' : 'richieste'} in attesa` : ''].filter(Boolean).join(' e ')}: i numeri possono ancora cambiare.` : ''];

  const disegna = () => {
    stato.riepilogoMotivi = motivi.checked; stato.riepilogoDettaglio = dettaglio.checked;
    const persone = r.operatori.filter((o) => o.assenze.length || o.elenco_sostituzioni.length);
    const quando = (s) => `${GIORNI_TUTTI[giornoDi(s.data)].slice(0, 3)} ${dataBreve(s.data)}, ${fasciaEstesa(s.fascia)}`;
    cont.replaceChildren(
      h('div', { class: 'stampa-periodo' }, `Riepilogo di ${nomeMese(mese)} · stampato il ${fmt(oggi())}`),
      aperti.length ? h('div', { class: 'allerta' }, aperti) : h('div', { class: 'allerta ok' }, 'Tutto deciso per questo mese: nessuna richiesta in attesa e nessun incarico da coprire.'),
      h('div', { class: 'riepilogo-kpi' },
        kpi(r.giorni_lavorativi, 'giorni lavorativi'),
        kpi(numIt(t.assenza_giorni), t.assenza_giorni === 1 ? 'giorno di assenza' : 'giorni di assenza'),
        kpi(`${numIt(t.verde_totale)} h`, 'di numero verde'),
        kpi(`${numIt(t.verde_extra)} h`, 'di ore extra (sostituzioni)'),
        kpi(t.sostituzioni, t.sostituzioni === 1 ? 'sostituzione' : 'sostituzioni')),
      r.giorni_chiusi?.length ? h('p', { class: 'nota-riepilogo' }, `Giorni di chiusura (non contati): ${r.giorni_chiusi.map((x) => `${dataBreve(x.data)} ${x.motivo}`).join(', ')}.`) : null,
      tab,
      h('p', { class: 'nota-riepilogo' }, nota),
      dettaglio.checked ? h('div', { class: 'dettagli-riepilogo' },
        h('h3', { class: 'sez-titolo' }, 'Dettaglio per persona'),
        persone.length ? persone.map((o) => h('section', { class: 'dettaglio-op' },
          h('h4', null, o.nome),
          o.assenze.length ? h('div', { class: 'riga-dettaglio' }, h('b', null, 'Assenze: '), descriviGiorni(o.assenze).join(' + '),
            motivi.checked ? ` · motivi: ${contaMotivi(o.assenze)}` : '') : null,
          o.elenco_sostituzioni.length ? h('div', { class: 'riga-dettaglio' }, h('b', null, 'Sostituzioni fatte:'),
            h('ul', null, o.elenco_sostituzioni.map((s) => h('li', null, `${quando(s)}: ${nomeIncarico(s)}${s.ore ? ` · ${numIt(s.ore)} h` : ''}`)))) : null))
          : h('p', { class: 'muto' }, 'In questo mese nessuna assenza e nessuna sostituzione.')) : null);
  };
  motivi.addEventListener('change', disegna);
  dettaglio.addEventListener('change', disegna);
  aggiungi(el,
    h('div', { class: 'barra-strumenti no-stampa' },
      h('div', { class: 'gruppo' },
        h('button', { 'aria-label': 'Mese precedente', title: 'Mese precedente', onclick: () => vai(spostaMese(mese, -1)) }, '◀'),
        h('button', { disabled: mese === questoMese, onclick: () => vai(questoMese) }, 'Questo mese'),
        h('button', { 'aria-label': 'Mese successivo', title: 'Mese successivo', onclick: () => vai(spostaMese(mese, 1)) }, '▶')),
      h('span', { class: 'periodo-mese' }, nomeMese(mese)),
      h('label', { class: 'check', for: 'ri-motivi' }, motivi, 'Mostra i motivi delle assenze'),
      h('label', { class: 'check', for: 'ri-dettaglio' }, dettaglio, 'Dettaglio giorno per giorno'),
      h('button', { class: 'primario', onclick: () => print() }, 'Stampa o salva in PDF')),
    cont);
  disegna();
}

// registro
// ogni voce del registro in italiano semplice, con una categoria per filtrare
const CATEGORIE_REGISTRO = { accessi: 'Accessi e sicurezza', assenze: 'Assenze', sostituzioni: 'Sostituzioni', griglia: 'Griglia e rotazione', gestione: 'Operatori e impostazioni' };
const NOMI_IMPOSTAZIONI = { massimale_assenti: 'massimo di assenti', tetto_ore_verde: 'ore di verde a testa', ore_minime_verde: 'ore minime a persona', ore_verde_settimanali: 'ore di verde a settimana', rosso_settimanali: 'linee rosse a settimana', reception_settimanali: 'reception a settimana', ancora_ciclo: 'inizio del ciclo' };
function descriviRegistro(azione, d) {
  const nome = (id) => (id != null ? nomeOp(id) : 'un operatore');
  const giorni = (l) => descriviGiorni(l || []).join(' + ');
  const cella = (c) => (c?.tipo ? cosaTxt(c) : 'vuota');
  const nota = (t) => (t ? ` · ${t}` : '');
  const x = {
    login: ['accessi', 'Accesso al sito'],
    login_fallito: ['accessi', `Password sbagliata${d.tentativi ? ` (tentativo ${d.tentativi} di 5)` : ''}`, 'attesa'],
    account_bloccato: ['accessi', 'Account bloccato per 15 minuti dopo troppi tentativi sbagliati', 'no'],
    mfa_ok: ['accessi', 'Verifica a due passaggi completata'],
    mfa_fallita: ['accessi', 'Codice di verifica a due passaggi sbagliato', 'attesa'],
    admin_creato: ['accessi', `Creato l'account dell'amministratore «${d.login}»`],
    password_reimpostata: ['accessi', `${nome(d.operatore_id)} ha scelto una nuova password`],
    password_reimpostata_admin: ['accessi', `Password dell'amministratore «${d.login}» cambiata`, 'attesa'],
    invito_creato: ['accessi', `Creato l'invito per ${nome(d.operatore_id)}`],
    invito_reimpostazione: ['accessi', `Creato un invito per reimpostare l'accesso di ${nome(d.operatore_id)}`],
    operatore_registrato: ['accessi', `${nome(d.operatore_id)} ha completato la registrazione`],
    operatore_creato: ['gestione', `Aggiunto l'operatore ${nome(d.id)} (codice ${d.codice})`],
    operatore_modificato: ['gestione', `Modificati i dati di ${nome(d.id)}${d.in_rotazione === false ? ' · fuori dalla rotazione' : ''}`],
    impostazioni_modificate: ['gestione', `Impostazioni cambiate: ${Object.keys(d.dopo || {}).map((k) => `${NOMI_IMPOSTAZIONI[k] || k} ${d.prima?.[k] ?? '?'} → ${d.dopo[k]}`).join(', ')}`],
    assenza_richiesta: ['assenze', `Richiesta di assenza: ${d.data ? dataFrase(d.data) : ''}, ${d.tipo ? descrAssenza(d.tipo) : ''}${nota(d.motivo ? `motivo: ${d.motivo}` : '')}${d.oltre_massimale ? ' · oltre il massimo di assenti' : ''}`],
    assenza_approvata: ['assenze', `Approvata l'assenza di ${nome(d.operatore_id)}: ${giorni(d.giorni)}${d.oltre_massimale ? ' (oltre il massimo di assenti)' : ''}${nota(d.motivazione ? `nota: ${d.motivazione}` : '')}`],
    assenza_rifiutata: ['assenze', `Rifiutata la richiesta di ${nome(d.operatore_id)}: ${giorni(d.giorni)}${nota(d.motivazione ? `motivo: ${d.motivazione}` : '')}`, 'attesa'],
    assenza_annullata: ['assenze', `${nome(d.operatore_id)} ha annullato o ritirato l'assenza: ${d.data ? dataFrase(d.data) : ''}, ${d.tipo ? descrAssenza(d.tipo) : ''}`],
    assenza_annullata_admin: ['assenze', `Annullata dalla coordinatrice l'assenza di ${nome(d.operatore_id)}: ${d.data ? dataFrase(d.data) : ''}, ${d.tipo ? descrAssenza(d.tipo) : ''}`],
    assenza_inserita_admin: ['assenze', `Inserita dalla coordinatrice l'assenza di ${nome(d.operatore_id)}: ${d.data ? dataFrase(d.data) : ''}, ${d.tipo ? descrAssenza(d.tipo) : ''}${nota(d.motivo)}`],
    assenza_oltre_massimale_autorizzata: ['assenze', `Inserita oltre il massimo di assenti l'assenza di ${nome(d.operatore_id)}: ${d.data ? dataFrase(d.data) : ''}${nota(d.motivazione ? `motivazione: ${d.motivazione}` : '')}`, 'attesa'],
    chiusura_aggiunta: ['gestione', `Segnata la chiusura dell'ufficio: ${d.data ? dataFrase(d.data) : ''}${nota(d.motivo)}${d.decisioni_tolte ? ` · ${d.decisioni_tolte} sostituzioni annullate` : ''}`],
    chiusura_tolta: ['gestione', `Tolta la chiusura dell'ufficio: ${d.data ? dataFrase(d.data) : ''}`],
    operatore_disattivato: ['gestione', `Disattivato ${nome(d.id)}${d.decisioni_tolte ? ` · ${d.decisioni_tolte} sostituzioni tornate da decidere` : ''}`, 'attesa'],
    operatore_riattivato: ['gestione', `Riattivato ${nome(d.id)}`],
    dati_demo_creati: ['gestione', `Creati dati di prova: ${d.operatori} operatori, ${d.celle} incarichi`],
    configurazione_salvata: ['gestione', 'Salvata la configurazione in un file'],
    configurazione_ripristinata: ['gestione', `Ripristinata la configurazione salvata il ${d.salvata_il ? quandoTs(d.salvata_il) : '?'}: ${d.operatori} operatori, ${d.incarichi} incarichi, ${d.assenze} assenze`, 'no'],
    dati_svuotati: ['gestione', `Tolto tutto: ${d.operatori} operatori, ${d.incarichi} incarichi, ${d.assenze} assenze${d.impostazioni_iniziali ? ' (e impostazioni iniziali)' : ''}`, 'no'],
    avvisi_letti: ['assenze', `Visti ${(d.ids || []).length} avvisi di annullamento`],
    notifiche_lette: ['sostituzioni', `${nome(d.operatore_id)} ha visto ${(d.ids || []).length === 1 ? 'un avviso' : `${(d.ids || []).length} avvisi`} sui suoi incarichi in più`],
    assenza_segnata: ['assenze', `Assenza segnata (versione precedente): ${d.data ? dataFrase(d.data) : ''}`],
    assenza_bloccata_massimale: ['assenze', `Richiesta oltre il massimo di assenti (versione precedente): ${d.data ? dataFrase(d.data) : ''}`],
    richiesta_massimale_autorizzata: ['assenze', `Autorizzata una richiesta oltre il massimo (versione precedente)${nota(d.motivazione)}`],
    richiesta_massimale_rifiutata: ['assenze', 'Rifiutata una richiesta oltre il massimo (versione precedente)'],
    proposta_accettata: ['sostituzioni', `Confermate le proposte del ${d.data ? dataFrase(d.data) : 'giorno'}`],
    proposta_decisa: ['sostituzioni', `Decise le sostituzioni del ${d.data ? dataFrase(d.data) : 'giorno'}${typeof d.decise === 'number' ? `: ${d.decise} ${d.decise === 1 ? 'incarico' : 'incarichi'}` : ''}`],
    proposta_rifiutata: ['sostituzioni', 'Proposte del giorno rifiutate'],
    decisione_annullata: ['sostituzioni', `Annullata la decisione su ${nome(d.operatore_assente_id)} (${d.data ? dataFrase(d.data) : ''}, ${d.fascia ? fasciaEstesa(d.fascia) : ''})${nota(d.motivo)}`],
    cella_modificata: ['griglia', `Griglia, settimana tipo ${d.settimana_tipo}: ${nome(d.operatore_id)}, ${GIORNI[d.giorno]} ${d.fascia ? fasciaEstesa(d.fascia) : ''}: ${cella(d.precedente)} → ${cella(d)}`],
    cella_svuotata: ['griglia', `Griglia, settimana tipo ${d.settimana_tipo}: ${nome(d.operatore_id)}, ${GIORNI[d.giorno]} ${d.fascia ? fasciaEstesa(d.fascia) : ''}: svuotata (c'era ${cella(d.precedente)})`],
    importazione_excel: ['griglia', `Importato un file Excel: settimane ${(d.settimane || []).join(', ')}, ${d.celle} celle, ${d.differenze} differenze${d.operatori_creati ? `, creati ${d.operatori_creati} operatori` : ''}`],
    rotazione_accettata: ['griglia', `Applicata la rotazione: ${d.cambi} cambi nelle settimane tipo`],
    rotazione_rifiutata: ['griglia', 'Proposta di rotazione rifiutata'],
  }[azione];
  return x ? { cat: x[0], testo: x[1], gravita: x[2] ?? null } : { cat: 'gestione', testo: azione.replace(/_/g, ' '), gravita: null };
}

async function sRegistro(el) {
  const r = (await prova(() => api('GET', '/api/registro'))) || [];
  const voci = r.map((x) => {
    let d = {};
    try { d = JSON.parse(x.dettaglio); } catch { /* dettaglio non leggibile: si mostra grezzo */ }
    return { ...x, ...descriviRegistro(x.azione, d && typeof d === 'object' ? d : {}) };
  });
  const filtra = (k) => {
    stato.filtroRegistro = k;
    for (const riga of tab.tBodies[0].rows) riga.dataset.nascosto = k === 'tutti' || riga.dataset.cat === k ? '0' : '1';
    for (const b of el.querySelectorAll('.filtro')) b.setAttribute('aria-pressed', String(b.dataset.k === k));
    applicaRicerca();
  };
  const conta = (k) => voci.filter((v) => k === 'tutti' || v.cat === k).length;
  const k0 = ['tutti', ...Object.keys(CATEGORIE_REGISTRO)].includes(stato.filtroRegistro) ? stato.filtroRegistro : 'tutti';
  const tab = tabella([{ t: 'Quando', cls: 'col-quando' }, 'Chi', 'Cosa è successo'],
    voci.map((v) => {
      const tr = h('tr', { 'data-cat': v.cat },
        h('td', { 'data-v': String(v.ts).padStart(15, '0'), class: 'col-quando' }, quandoTs(v.ts)),
        h('td', null, v.login ?? h('span', { class: 'muto' }, 'sistema')),
        h('td', null, v.gravita ? h('span', { class: `badge ${v.gravita}` }, v.gravita === 'no' ? 'importante' : 'attenzione') : null, v.gravita ? ' ' : null, v.testo,
          h('details', { class: 'tecnico' }, h('summary', null, 'dettaglio tecnico'), h('code', null, `${v.azione} ${v.dettaglio}`))));
      tr.dataset.nascosto = k0 === 'tutti' || v.cat === k0 ? '0' : '1';
      return tr;
    }), 'Il registro è vuoto.');
  aggiungi(el,
    h('div', { class: 'guida' }, h('strong', null, 'Cos\'è: '), 'l\'elenco di tutto quello che è stato fatto nel sito, dal più recente. Non si può modificare né cancellare: ogni riga è legata alla precedente, quindi un\'alterazione si scopre. Si vedono le ultime 200 azioni.'),
    h('div', { class: 'filtri', role: 'group', 'aria-label': 'Mostra solo' },
      ['tutti', ...Object.keys(CATEGORIE_REGISTRO)].filter((k) => k === 'tutti' || conta(k)).map((k) => h('button', { type: 'button', class: 'filtro', 'data-k': k, 'aria-pressed': String(k === k0), onclick: () => filtra(k) },
        k === 'tutti' ? 'Tutto' : CATEGORIE_REGISTRO[k], h('span', { class: 'n' }, conta(k))))),
    tab);
  applicaRicerca();
}


avvia();
