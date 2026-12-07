'use strict';
// guscio dell'app: menu laterale a gruppi, barra in basso del telefono, testata delle pagine, avvisi in cima

// parte del coordinamento. L'ordine dà anche le scorciatoie Alt+1...8, che funzionano ma non sono scritte a schermo
const SEZIONI = [
  ['richieste', 'Assenze e richieste'], ['proposte', 'Proposte del giorno'],
  ['griglia', 'Griglia settimane tipo'], ['rotazione', 'Rotazione'], ['riepilogo', 'Riepilogo mensile'],
  ['operatori', 'Persone e accessi'], ['impostazioni', 'Impostazioni'], ['registro', 'Registro modifiche'],
];
// «I miei turni» c'è solo per un coordinatore che partecipa ai turni
const SEZIONE_TURNI = ['turni', 'I miei turni'];
const GRUPPI_MENU = [['Ogni giorno', ['richieste', 'proposte', 'turni']], ['Pianificazione', ['griglia', 'rotazione', 'riepilogo']], ['Gestione', ['operatori', 'impostazioni', 'registro']]];
const ICONE_SEZIONI = { richieste: 'posta', proposte: 'lampadina', turni: 'calendario', griglia: 'griglia', rotazione: 'rotazione', riepilogo: 'documento', operatori: 'persone', impostazioni: 'impostazioni', registro: 'registro' };
// sul telefono: quattro voci sempre in basso, le altre nel foglio «Altro»
const SEZIONI_IN_BASSO = ['richieste', 'proposte', 'griglia', 'operatori'];
let sezione = 'griglia';
const SOTTOTITOLI = {
  griglia: 'Chi fa cosa, giorno per giorno, nelle tre settimane che si ripetono (M = mattina, P = pomeriggio).',
  richieste: 'Richieste da approvare, assenze da inserire e assenze già approvate.',
  proposte: 'Chi sostituisce le persone assenti: il programma propone, tu controlli e confermi.',
  rotazione: 'Facoltativa: se non fai niente ogni ciclo resta uguale. Qui vedi quanto ha fatto ognuno e puoi proporre dei cambi.',
  riepilogo: 'Assenze, ore di numero verde e sostituzioni di ogni persona nel mese, da stampare.',
  operatori: 'Chi lavora in ufficio, chi può entrare nel sito e chi va ancora invitato.',
  impostazioni: 'Le regole che il programma usa per assenze, numero verde e ciclo delle settimane.',
  registro: 'Tutte le modifiche, con chi le ha fatte e quando. Non si possono cancellare.',
  turni: 'I tuoi incarichi della settimana e le tue assenze.',
};
const sezioniVisibili = () => (stato.io?.in_calendario ? [...SEZIONI, SEZIONE_TURNI] : SEZIONI);
const titoloSezione = (k) => sezioniVisibili().find(([x]) => x === k)?.[1] ?? '';
// titoli corti per l'intestazione del telefono e per il menu
const TITOLI_BREVI = { griglia: 'Griglia', richieste: 'Richieste', proposte: 'Proposte', rotazione: 'Rotazione', riepilogo: 'Riepilogo', operatori: 'Persone', impostazioni: 'Impostazioni', registro: 'Registro', turni: 'I miei turni' };

// modifiche non salvate (impostazioni): prima di cambiare schermata chiedo conferma
async function puoiLasciare() {
  if (!stato.nonSalvato?.()) return true;
  if (!(await conferma('Hai cambiato delle impostazioni senza salvarle. Vuoi uscire e perdere le modifiche?', { ok: 'Esci senza salvare', annulla: 'Resta qui' }))) return false;
  stato.nonSalvato = null;
  return true;
}
window.addEventListener('beforeunload', (ev) => { if (stato.nonSalvato?.()) { ev.preventDefault(); ev.returnValue = ''; } });
async function apri(k) {
  if (k === sezione && stato.nonSalvato?.()) return; // sono già qui: ricaricare farebbe perdere le modifiche
  if (k !== sezione && !(await puoiLasciare())) return;
  sezione = k; vistaAdmin();
}

// azioni della pagina: la schermata le chiede mentre si disegna con azioniPagina({ testo, icona, azione, primario }),
// il guscio le mette nella testata sul computer e in alto a destra (solo icona) sul telefono
stato.azioniPagina = [];
function azioniPagina(...voci) { stato.azioniPagina.push(...voci.flat().filter(Boolean)); }
// testata della pagina: titolo, una frase e le azioni. Scrive anche il titolo corto nell'intestazione del telefono
function testataPagina({ titolo, breve, frase, azioni = stato.azioniPagina }) {
  $('#titolo-mobile').textContent = breve ?? titolo;
  const sulTelefono = azioni.slice(0, 2).map((a) => bottone(a.testo, { icona: a.icona ?? 'piu', soloIcona: Boolean(a.icona), classe: a.icona ? 'discreto' : 'discreto piccolo', azione: a.azione }));
  // più di due azioni: le altre vanno nel menu dei tre puntini
  if (azioni.length > 2) sulTelefono[1] = bottone('Altre azioni', { icona: 'altro', soloIcona: true, classe: 'discreto', azione: () => menuAzioni('Azioni', azioni.slice(1)) });
  $('#azioni-mobile').replaceChildren(...sulTelefono);
  return h('div', { class: 'testata testata-pagina' },
    h('div', { class: 'testata-testo' }, h('h1', null, titolo), frase ? h('p', { class: 'sottotitolo' }, frase) : null),
    azioni.length ? h('div', { class: 'testata-azioni' }, azioni.map((a) => bottone(a.testo, { icona: a.icona, classe: a.primario ? 'primario' : '', azione: a.azione }))) : null);
}

async function vistaAdmin() {
  document.body.classList.remove('menu-aperto');
  chiudiCassetto();
  stato.dopoRicerca = null;
  stato.nonSalvato = null;
  const cambio = stato.ultimaSezione !== sezione;
  const y = cambio ? 0 : window.scrollY;
  const testata = () => testataPagina({ titolo: titoloSezione(sezione), breve: TITOLI_BREVI[sezione], frase: SOTTOTITOLI[sezione] });
  // scheletro grigio mentre arrivano i dati (solo se cambio sezione, sennò la pagina salta)
  if (cambio) { stato.azioniPagina = []; mostra(testata(), h('div', { class: 'pannello' }, scheletro(7))); }
  stato.operatori = (await prova(() => api('GET', '/api/operatori'))) || [];
  stato.imp = (await prova(() => api('GET', '/api/impostazioni'))) || {};
  // se nel frattempo la sessione è scaduta sono già tornato all'accesso, non ridisegno la pagina sopra
  if (!stato.csrf) return;
  // la prima volta la griglia si apre sulla settimana tipo di questa settimana
  if (!stato.settimanaIniziale) { stato.settimanaIniziale = true; settimanaGriglia = settimanaTipoDi(oggi()) ?? 1; }
  const [avvisi, richieste, annulli, io] = await Promise.all([calcolaAvvisi(), api('GET', '/api/richieste').catch(() => []), api('GET', '/api/avvisi').catch(() => []), api('GET', '/api/io').catch(() => null)]);
  [stato.avvisi, stato.richieste, stato.annulli] = [avvisi, richieste, annulli];
  if (io && stato.io) Object.assign(stato.io, { registro_ok: io.registro_ok, in_calendario: io.in_calendario });
  if (stato.io?.in_calendario) avviaControlloNotifiche(); // il relativo nei turni riceve gli avvisi anche fuori da «I miei turni»
  if (!titoloSezione(sezione)) sezione = 'griglia';
  disegnaMenu();
  // i miei turni: la schermata dell'operatore dentro il guscio del coordinamento. Se operatore.js offre sMieiTurni(el) uso quella,
  // altrimenti la vecchia vistaOperatore() che disegna da sola tutta la pagina
  if (sezione === 'turni' && typeof sMieiTurni !== 'function') { stato.ultimaSezione = sezione; testataPagina({ titolo: titoloSezione('turni'), breve: TITOLI_BREVI.turni, azioni: [] }); await vistaOperatore(); return; }
  stato.azioniPagina = [];
  const corpo = h('div', { class: 'pannello' });
  const f = { griglia: sGriglia, richieste: sRichieste, proposte: sProposte, rotazione: sRotazione, riepilogo: sRiepilogo, operatori: sOperatori, impostazioni: sImpostazioni, registro: sRegistro, turni: typeof sMieiTurni === 'function' ? sMieiTurni : null }[sezione];
  await f(corpo);
  // il titolo del giorno della griglia sul telefono resta: dice a quale giorno si riferiscono blocchi e totali
  const primo = corpo.querySelector(':scope > h2:not(.gr-titolo-giorno)');
  if (primo && primo.textContent.length < 40) primo.remove();
  // richieste da approvare: avviso in cima a ogni schermata, con il motivo
  mostra(testata(), h('div', { id: 'banner-richieste' }), corpo);
  disegnaBannerRichieste();
  window.scrollTo(0, y);
  stato.ultimaSezione = sezione;
  applicaRicerca();
  if (stato.focusCella) { document.querySelector(`td[data-k="${stato.focusCella}"]`)?.focus(); stato.focusCella = null; }
}

function contatori() {
  // le richieste del coordinatore relativo le decide solo l'assoluto: al relativo non vanno contate
  const nRichieste = richiesteDaDecidere(stato.richieste).length + raggruppaAnnulli(stato.annulli || []).length;
  return { proposte: [(stato.avvisi || []).length, 'assenze con incarichi scoperti'], richieste: [nRichieste, 'richieste da approvare o annullamenti da vedere'], turni: [(stato.notifiche || []).length, 'avvisi da leggere'] };
}
function disegnaMenu() {
  const conta = contatori();
  const visibili = new Set(sezioniVisibili().map(([k]) => k));
  const voceMenu = (k) => h('button', { type: 'button', class: k === sezione ? 'attivo' : '', 'aria-current': k === sezione ? 'page' : null,
    title: `${titoloSezione(k)}${SEZIONI.findIndex(([x]) => x === k) >= 0 ? ` (Alt+${SEZIONI.findIndex(([x]) => x === k) + 1})` : ''}`, onclick: () => apri(k) },
  icona(ICONE_SEZIONI[k]), h('span', null, TITOLI_BREVI[k]),
  conta[k]?.[0] ? h('span', { class: 'conta', 'aria-label': `: ${conta[k][0]} ${conta[k][1]}` }, conta[k][0]) : null);
  $('#menu').replaceChildren(...GRUPPI_MENU.map(([nome, voci]) => {
    const qui = voci.filter((k) => visibili.has(k));
    return qui.length ? h('div', { class: 'gruppo-menu', role: 'group', 'aria-label': nome }, h('div', { class: 'titolo-gruppo', 'aria-hidden': 'true' }, nome), qui.map(voceMenu)) : null;
  }));
  $('#titolo-mobile').textContent = TITOLI_BREVI[sezione];
  // telefono: le quattro sezioni più usate in basso, a portata di pollice, e «Altro»
  const inAltro = !SEZIONI_IN_BASSO.includes(sezione);
  disegnaNavBasso([...SEZIONI_IN_BASSO.map((k) => ({ chiave: k, testo: TITOLI_BREVI[k], icona: ICONE_SEZIONI[k], conta: conta[k]?.[0], descrizioneConta: conta[k]?.[1], azione: () => apri(k) })),
    { chiave: 'altro', testo: 'Altro', icona: 'menu', azione: foglioAltro, attiva: inAltro }], sezione);
}
// barra in basso del telefono: voci = [{ chiave, testo, icona, conta, azione, attiva }]
function disegnaNavBasso(voci, attiva) {
  $('#nav-basso').replaceChildren(...voci.map((v) => {
    const sel = v.attiva ?? v.chiave === attiva;
    return h('button', { type: 'button', 'aria-current': sel ? 'page' : null, 'data-chiave': v.chiave, onclick: v.azione },
      h('span', { class: 'icona-nav' }, icona(v.icona)), h('span', { class: 'nome' }, v.testo),
      v.conta ? h('span', { class: 'conta', 'aria-label': `: ${v.conta} ${v.descrizioneConta ?? 'da vedere'}` }, v.conta) : null);
  }));
}
// foglio «Altro» del telefono: le altre sezioni, l'aspetto e l'uscita
function foglioAltro() {
  const conta = contatori();
  // «I miei turni» (coordinatore relativo nei turni) per primo: è la cosa sua
  const altre = sezioniVisibili().map(([k]) => k).filter((k) => !SEZIONI_IN_BASSO.includes(k)).sort((a, b) => (b === 'turni') - (a === 'turni'));
  menuAzioni(stato.io?.nome || stato.io?.login || 'Menu', [
    ...altre.map((k) => ({ testo: titoloSezione(k), icona: ICONE_SEZIONI[k], attiva: k === sezione, conta: conta[k]?.[0], azione: () => apri(k) })),
    null, ...controlliAspetto(), null,
    { testo: 'Esci dal sito', icona: 'esci', pericolo: true, azione: esci },
  ], { sotto: descriviLivello() });
}
// «Coordinatore assoluto», «Coordinatore relativo» oppure niente (se il server non lo dice ancora)
function descriviLivello() {
  const l = stato.io?.livello;
  if (stato.io?.ruolo !== 'admin') return stato.io?.login ? `Codice utente: ${stato.io.login}` : null;
  return l === 'assoluto' ? 'Coordinatore assoluto' : l === 'relativo' ? 'Coordinatore relativo' : 'Coordinamento';
}

// operatore sul telefono: Turni, Assenze, Avvisi in basso; il profilo (tema, testo grande, esci) col tasto in alto.
// operatore.js può definire cambiaSchedaOperatore(chiave) per mostrare viste separate; finché non c'è, scorro alla parte giusta
const SCHEDE_OPERATORE = [['turni', 'Turni', 'calendario'], ['assenze', 'Assenze', 'calendario-x'], ['avvisi', 'Avvisi', 'campanello']];
function disegnaNavOperatore() {
  const n = (stato.notifiche || []).length;
  disegnaNavBasso(SCHEDE_OPERATORE.map(([k, t, ic]) => ({ chiave: k, testo: t, icona: ic, conta: k === 'avvisi' ? n : 0, descrizioneConta: 'avvisi da leggere', azione: () => vaiSchedaOperatore(k) })), stato.schedaOp ?? 'turni');
}
function vaiSchedaOperatore(k) {
  stato.schedaOp = k;
  if (typeof cambiaSchedaOperatore === 'function') { cambiaSchedaOperatore(k); disegnaNavOperatore(); return; }
  const dove = { turni: '.settimana-op, .barra-settimana', assenze: '.prossime-assenze', avvisi: '#banner-notifiche' }[k];
  const el = k === 'turni' ? null : $(dove);
  if (k === 'avvisi' && !(stato.notifiche || []).length) messaggio('Nessun avviso da leggere: quando qualcosa cambia lo trovi qui');
  if (el && el.childElementCount !== 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else window.scrollTo({ top: 0, behavior: 'smooth' });
  disegnaNavOperatore();
}
// foglio del profilo: chi sono, aspetto, uscita (sul telefono non c'è posto in alto)
function foglioProfilo() {
  menuAzioni($('#utente').textContent || stato.io?.login || 'Profilo', [...controlliAspetto(), null, { testo: 'Esci dal sito', icona: 'esci', pericolo: true, azione: esci }], { sotto: descriviLivello() });
}

// avviso in cima a ogni schermata: richieste che aspettano una decisione, con il motivo
function disegnaBannerRichieste() {
  const gruppi = richiesteDaDecidere(stato.richieste);
  const nAvvisi = gruppi.length + raggruppaAnnulli(stato.annulli || []).length;
  document.title = nAvvisi ? `(${nAvvisi}) Turni ufficio` : 'Turni ufficio';
  const box = $('#banner-richieste');
  if (!box) return;
  const nodi = [];
  // il server controlla ogni tanto se il registro è stato alterato: deve vedersi in ogni schermata
  if (stato.io?.registro_ok === false) {
    const a = avviso('errore', 'Attenzione: il registro delle modifiche risulta alterato.',
      'Potrebbe essere stato manomesso o danneggiato: non fidarti dei dati finché non viene controllato. Avvisa chi gestisce il server (comando «npm run verifica-registro»).');
    nodi.push(a);
  }
  // nella pagina delle richieste si vedono già per intero
  if (sezione !== 'richieste') {
    if (gruppi.length) {
      const nomi = gruppi.slice(0, 3).map((g) => g.nome).join(', ');
      const a = avviso('attenzione', `${gruppi.length} ${gruppi.length === 1 ? 'richiesta di assenza da decidere' : 'richieste di assenza da decidere'}`,
        `${nomi}${gruppi.length > 3 ? ` e altri ${gruppi.length - 3}` : ''}`, bottone('Vai alle richieste', { classe: 'primario', azione: () => apri('richieste') }));
      a.setAttribute('role', 'status');
      nodi.push(a);
    }
    const annulli = avvisoAnnulli();
    if (annulli) nodi.push(annulli);
  }
  box.replaceChildren(...nodi);
}

// ogni mezzo minuto guardo se ci sono novità per il coordinamento (richieste, annullamenti) senza ricaricare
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
  // quelle del coordinatore relativo, viste dal relativo, non sono «nuove da decidere»
  const arrivate = nuove.filter((r) => !viste.has(r.id) && r.puoi_decidere !== false);
  const annullate = annulli.filter((a) => !vistiAnnulli.has(a.id));
  // se l'altro coordinatore ha già deciso qualcosa, la lista in vista va aggiornata anche senza richieste nuove
  const sparite = [...viste].some((id) => !nuove.some((r) => r.id === id));
  stato.richieste = nuove; stato.annulli = annulli;
  disegnaMenu(); disegnaBannerRichieste();
  if (!arrivate.length && !annullate.length && !sparite) return;
  if (annullate.length) {
    const a = annullate[0];
    messaggio(`${a.nome} ha ${a.dettaglio.stato_prima === 'approvata' ? 'annullato l\'assenza' : 'ritirato la richiesta'} (${dataFrase(a.dettaglio.data)})`, false, 10000);
  } else if (arrivate.length) {
    const g = raggruppaRichieste(arrivate)[0];
    messaggio(`Nuova richiesta di assenza: ${g.nome} (${g.motivo || 'senza motivo'})`, false, 10000);
  }
  if (sezione === 'richieste' && !document.querySelector('dialog[open]')) vistaAdmin();
}
