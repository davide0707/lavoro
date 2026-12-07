'use strict';
// coordinatore: griglia delle settimane tipo, Excel, immagine

let settimanaGriglia = 1;
// sigle: il colore non basta (stampa in bianco e nero, daltonismo)
const SIGLE = { VERDE: 'V', 'VERDE ROSSO': 'V+R', ROSSO: 'R', RECEPTION: 'REC', SPORTELLO: 'SP', ALTRO: 'ALT' };
const storiaGriglia = []; // modifiche di questa sessione, per "annulla ultima modifica"
let trascinata = null;
let celleCorrenti = new Map(); // le celle che vedo adesso, mi servono per «Copia in…»
const testoCella = (c) => (c?.tipo ? [c.tipo, c.etichetta && c.etichetta !== c.tipo ? c.etichetta : '', c.ore ? `${c.ore}h` : ''].filter(Boolean).join(' ') : 'vuota');
// la stessa cella a parole, per messaggi e lettori di schermo
const descrivi = (c) => (c?.tipo ? `${nomeIncarico(c)}${c.ore ? `, ${numIt(c.ore)} ore` : ''}` : 'libero');
// nelle celle strette della tabella: «Verde» invece di «Numero verde»
const nomeBreve = (c) => {
  const semplice = !c.etichetta || c.etichetta.toUpperCase() === c.tipo;
  return semplice && c.tipo === 'VERDE' ? 'Verde' : semplice && c.tipo === 'VERDE ROSSO' ? 'Verde + rossa' : nomeIncarico(c);
};
const fasciaEstesa = (f) => (f === 'M' ? 'mattina' : 'pomeriggio');
const classeTipo = (c) => c.tipo.replace(' ', '-');
const testoAssenza = (motivo) => (motivo ? `Assente: ${motivo}` : 'Assente');
function settimanaTipoDi(iso) {
  const a = stato.imp?.ancora_ciclo;
  return a ? tipoSettimana(iso, a) : null;
}

// un ciclo = 3 settimane di fila dal lunedì di inizio ciclo (impostazioni), numerati da 0 senza fermarsi mai
const cicloDi = (iso) => Math.floor(Math.round((Date.parse(lunedi(iso)) - Date.parse(lunedi(stato.imp.ancora_ciclo))) / 604800000) / 3);
const inizioCiclo = (n) => piu(lunedi(stato.imp.ancora_ciclo), n * 21);
// nome di un operatore dal suo id (serve anche a proposte e registro)
const nomeOp = (id) => stato.operatori.find((o) => o.id === id)?.nome ?? `#${id}`;
// dal lunedì della prima settimana al venerdì della terza: "7–25 dic", "28 dic – 15 gen"
function periodoCicloBreve(n) {
  const da = inizioCiclo(n), a = piu(da, 18);
  return da.slice(5, 7) === a.slice(5, 7) ? `${Number(da.slice(8, 10))}–${dataBreve(a)}` : `${dataBreve(da)} – ${dataBreve(a)}`;
}
// per le persone i cicli ripartono da 1 ogni anno: un ciclo è dell'anno in cui comincia (quello di fine dicembre resta dell'anno vecchio)
function numeroNellAnno(n) {
  const inizioAnno = `${inizioCiclo(n).slice(0, 4)}-01-01`;
  let primo = Math.max(0, cicloDi(inizioAnno));
  if (inizioCiclo(primo) < inizioAnno) primo += 1;
  return n - primo + 1;
}
// i cicli del menu della griglia, divisi per anno: da quello che contiene il 1° gennaio di quest'anno
// (o dal primo ciclo, se il programma è partito dopo) fino alla fine dell'anno prossimo
function cicliPerAnno() {
  const anno = Number(oggi().slice(0, 4));
  const gruppi = new Map();
  for (let n = Math.max(0, cicloDi(`${anno}-01-01`)); n <= cicloDi(`${anno + 1}-12-31`); n++) {
    const a = Number(inizioCiclo(n).slice(0, 4));
    if (!gruppi.has(a)) gruppi.set(a, []);
    gruppi.get(a).push(n);
  }
  return [...gruppi];
}

// la griglia è il modello: una cella vale in tutte le settimane tipo N. Se in quei giorni la persona è assente chiedo conferma
async function confermaImpatto(o, giorno, fascia, prima, nuovo) {
  if (testoCella(prima) === testoCella(nuovo)) return true;
  const assenze = await api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 84)}`).catch(() => []);
  const toccate = assenze.filter((x) => x.stato === 'approvata' && x.operatore_id === o.id && giornoDi(x.data) === giorno
    && tipoSettimana(x.data, stato.imp.ancora_ciclo) === settimanaGriglia && fasceAssenza(x.tipo).includes(fascia));
  if (!toccate.length) return true;
  return conferma(`${o.nome} è assente ${toccate.slice(0, 4).map((x) => dataFrase(x.data)).join(', ')}${toccate.length > 4 ? ' e altri giorni' : ''}: cambiando questa cella cambiano gli incarichi da coprire in quei giorni, anche dove hai già deciso i sostituti. Vuoi continuare?`,
    { titolo: `${o.nome} è assente in quei giorni`, ok: 'Cambia comunque' });
}

// prima di stampare o esportare: se la griglia ha degli avvisi li mostro, così non esce un foglio sbagliato senza che me ne accorga
function controllaPoi(frasi, azione, verbo) {
  if (!frasi.length) return azione();
  const d = dialogo('La griglia ha degli avvisi',
    h('p', null, `Prima di ${verbo} guarda cosa non torna:`),
    h('ul', null, frasi.map((f) => h('li', null, virgola(f)))),
    h('div', { class: 'riga' },
      h('button', { class: 'primario', onclick: () => { d.close(); azione(); } }, `${verbo[0].toUpperCase()}${verbo.slice(1)} comunque`),
      h('button', { onclick: () => d.close() }, 'Torna alla griglia')));
}

async function salvaCella(o, giorno, fascia, prima, nuovo, annullando = false, silenzioso = false) {
  if (!annullando && !(await confermaImpatto(o, giorno, fascia, prima, nuovo))) return false;
  const corpo = { settimana_tipo: settimanaGriglia, giorno, fascia, operatore_id: o.id, tipo: nuovo?.tipo || '', etichetta: nuovo?.etichetta ?? '', ore: Number(nuovo?.ore ?? 0), forza_tetto: Boolean(nuovo?.forza_tetto) };
  try { await api('PUT', '/api/griglia', corpo); } catch (e) {
    if (e.codice === 'TETTO_SUPERATO' && await conferma(`${e.message}. Vuoi salvare comunque?`, { titolo: 'Troppe ore di verde', ok: 'Salva comunque' })) return salvaCella(o, giorno, fascia, prima, { ...nuovo, forza_tetto: true }, annullando, silenzioso);
    messaggio(e.message, true);
    return false;
  }
  const copia = (c) => (c?.tipo ? { tipo: c.tipo, etichetta: c.etichetta ?? '', ore: c.ore ?? 0 } : null);
  if (!annullando) storiaGriglia.push({ settimana: settimanaGriglia, o, giorno, fascia, prima: copia(prima), dopo: copia(nuovo) });
  if (silenzioso) return true;
  const dove = `${o.nome}, ${GIORNI[giorno].toLowerCase()} ${fasciaEstesa(fascia)}`;
  if (annullando) messaggio(`Annullato: ${dove} torna «${descrivi(nuovo)}»`, false, 5000);
  else if (testoCella(prima) === testoCella(nuovo)) messaggio('Nessuna differenza');
  else if (mobile()) avvisoFlottante({ titolo: 'Modifica salvata', testo: `${dove}: ora «${descrivi(nuovo)}». Vale per tutte le settimane tipo ${settimanaGriglia}.`, bottoni: [{ testo: 'Annulla modifica', azione: annullaUltima }] });
  else messaggio(`${dove}: era «${descrivi(prima)}», ora «${descrivi(nuovo)}». Vale per tutte le settimane tipo ${settimanaGriglia}.`, false, 5000);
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
  if (!(await conferma('Creo 15 operatori inventati e tre settimane tipo di esempio, per fare una prova. Quando vuoi li togli con «Togli tutto» in Impostazioni.', { titolo: 'Carico i dati di prova?', ok: 'Carica i dati' }))) return;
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
      h('li', null, h('b', null, 'Quando qualcuno è assente'), ': l\'operatore chiede l\'assenza e la richiesta arriva al coordinamento, che la approva o la rifiuta.'),
      h('li', null, h('b', null, 'Se restano incarichi scoperti'), ': in «Proposte del giorno» il programma propone chi sostituisce. Si controlla e si conferma.'),
      h('li', null, h('b', null, 'Chi sostituisce'), ' trova l\'incarico in più nella sua pagina e preme «Ho visto»: si vede se l\'ha visto.'),
      h('li', null, h('b', null, 'Fine mese'), ': il «Riepilogo mensile» ha ore, assenze e sostituzioni di ognuno, da stampare.'),
      h('li', null, h('b', null, 'Feste e ponti'), ': i giorni di chiusura si segnano in «Impostazioni».')),
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Ho capito')));
}
// percorso per partire da zero (nessun operatore) o per riempire una griglia ancora senza incarichi
function grigliaVuota() {
  const nOp = stato.operatori.length;
  const file = h('input', { type: 'file', accept: '.xlsx', hidden: true, 'aria-label': 'File Excel da importare', onchange: importaExcel });
  const importa = bottone('Importa da Excel', { icona: 'carica', classe: nOp ? 'primario' : '', azione: () => file.click() });
  const azioni = nOp
    ? [importa, bottone('Scarica il modello', { icona: 'scarica', azione: scaricaModello })]
    : [bottone('Aggiungi il primo operatore', { icona: 'utente-piu', classe: 'primario', azione: () => apri('operatori') }), importa,
      bottone('Carica dati di prova', { icona: 'lampadina', azione: caricaDatiDemo })];
  return h('div', { class: 'gr-vuoto no-stampa' },
    statoVuoto({ icona: 'griglia', titolo: nOp ? 'Nessun incarico ancora' : 'La griglia è ancora vuota',
      testo: nOp ? 'Tocca una casella per scegliere l\'incarico, oppure importa un file Excel già pronto.' : 'Aggiungi chi fa i turni, poi scegli chi fa cosa. Hai già un file Excel? Puoi importarlo.', azioni }),
    file,
    h('p', { class: 'aiuto gr-aiuto-vuoto' }, 'Non sai da dove cominciare? ', h('button', { type: 'button', class: 'link', onclick: aiutoBreve }, 'Leggi come funziona')));
}

async function sGriglia(el) {
  const corrente = settimanaTipoDi(oggi());
  const conAncora = Boolean(stato.imp?.ancora_ciclo);
  const cicloOggi = conAncora ? Math.max(0, cicloDi(oggi())) : 0;
  const ciclo = stato.cicloGriglia ?? cicloOggi;
  const giornoOggi = giornoDi(oggi());
  const tel = mobile();
  // «Mostra cambiamenti» disegna frecce sulla tabella: sul telefono non c'è, la griglia è a giorno
  const cambiamenti = Boolean(stato.cambiamenti) && !tel;
  const lunSel = stato.settimanaCambiamenti || lunedi(oggi());
  // "Mostra cambiamenti": guardo una settimana vera, e la settimana tipo è quella di quelle date
  if (cambiamenti) settimanaGriglia = settimanaTipoDi(lunSel) ?? settimanaGriglia;
  const lun = cambiamenti ? lunSel : lunedi(oggi());
  // date sotto i giorni: quelle della settimana scelta o, per la settimana tipo, della prossima volta che capita
  const lunVisto = cambiamenti ? lun : conAncora ? piu(inizioCiclo(ciclo), 7 * (settimanaGriglia - 1)) : null;
  const evidenziaOggi = lunVisto === lunedi(oggi()) && giornoOggi < 5;
  const periodo = String(stato.periodoModifiche ?? 7);
  const [celle, sett, modifiche, controlli] = await Promise.all([
    prova(() => api('GET', `/api/griglia/${settimanaGriglia}`)),
    cambiamenti ? api('GET', `/api/cambiamenti?da=${lun}&a=${piu(lun, 4)}`).catch(() => null)
      : lunVisto ? api('GET', `/api/assenze?da=${lunVisto}&a=${piu(lunVisto, 4)}`).then((assenze) => ({ assenze })).catch(() => null) : null,
    cambiamenti && periodo !== '0' ? api('GET', `/api/griglia/${settimanaGriglia}/modifiche?da=${piu(oggi(), -Number(periodo))}`).catch(() => []) : [],
    api('GET', '/api/griglia-controlli').catch(() => null),
  ]);
  const mappa = new Map((celle || []).map((c) => [`${c.operatore_id}|${c.giorno}|${c.fascia}`, c]));
  celleCorrenti = mappa;
  // controlli sui vincoli: sono avvisi, non blocchi (chi lavora sulla griglia sbaglia in buona fede, deve vederlo subito)
  const ctrl = controlli?.settimane?.find((x) => x.settimana === settimanaGriglia);
  const oltreTetto = new Set((ctrl?.oltre_tetto ?? []).map((x) => x.operatore_id));
  const celleDoppie = new Set((ctrl?.doppioni ?? []).flatMap((d) => d.operatori.map((p) => `${p.id}|${d.giorno}|${d.fascia}`)));
  const avvisiQui = (controlli?.avvisi ?? []).filter((a) => a.startsWith(`Settimana ${settimanaGriglia}:`));
  const problemaCella = (o, c, chiave) => [
    c && (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') && oltreTetto.has(o.id) ? `${o.nome} supera il massimo di ${numIt(controlli.tetto_ore_verde)} h di verde a settimana` : '',
    celleDoppie.has(chiave) ? 'Ci sono due persone sullo stesso incarico nella stessa fascia' : '',
  ].filter(Boolean);
  // assenze approvate della settimana: chiave della cella -> motivo
  const assenti = new Map();
  for (const x of sett?.assenze || []) {
    if (x.stato !== 'approvata') continue;
    for (const f of fasceAssenza(x.tipo)) assenti.set(`${x.operatore_id}|${giornoDi(x.data)}|${f}`, x.motivo || '');
  }
  const orePerOp = new Map();
  for (const c of celle || []) if (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') orePerOp.set(c.operatore_id, (orePerOp.get(c.operatore_id) ?? 0) + c.ore);
  const tetto = stato.imp.tetto_ore_verde;
  const cambi = cambiamenti ? leggiCambiamenti(sett, modifiche) : { voci: [], segni: new Map(), cambiate: new Map(), frecceTot: 0 };
  const catAttiva = (c) => stato.catCambi?.[c] !== false;
  const modoFrecce = () => stato.frecce ?? (cambi.frecceTot <= 6 ? 'tutte' : 'scelta');
  let anteprimaId = null;
  let frecceOra = [];
  let sceltaOra = null;
  let tab = null;

  const nota = (iso) => (iso === oggi() ? 'oggi' : iso === piu(oggi(), 1) ? 'domani' : dataFrase(iso));
  // un'unica striscia in cima, chiudibile: cosa c'è da coprire e cosa si sta modificando
  const daCoprire = stato.avvisi || [];
  const urgente = daCoprire.map((x) => x.data).sort()[0];
  const firmaStriscia = String(daCoprire.length);
  const striscia = !daCoprire.length || stato.stricciaGriglia === firmaStriscia ? null : h('div', { class: 'gr-striscia no-stampa' },
    avviso('attenzione', `${daCoprire.length} ${daCoprire.length === 1 ? 'assenza' : 'assenze'} da coprire`, `La prima: ${nota(urgente)}.`,
      bottone('Decidi', { classe: 'piccolo', azione: () => { stato.dataProposte = urgente; apri('proposte'); } })),
    bottone('Nascondi avviso', { icona: 'chiudi', soloIcona: true, classe: 'discreto', azione: () => { stato.stricciaGriglia = firmaStriscia; striscia.remove(); } }));
  striscia?.querySelectorAll('.avviso').forEach((a) => a.classList.add('compatto'));

  // contatori come chip: icona + parola, mai solo colore
  const chip = (testo, tono, titolo) => { const b = badge(tono, testo, tono === 'ok' ? 'spunta' : 'allerta'); if (titolo) b.title = titolo; return b; };
  const quadra = ctrl && ctrl.verde === ctrl.obiettivo_verde && ctrl.rosso === ctrl.obiettivo_rosso && ctrl.reception === ctrl.obiettivo_reception;
  const chips = h('div', { class: 'gr-chips no-stampa', role: 'status', 'aria-label': 'Controlli sulla settimana tipo' }, !ctrl ? null : [
    chip(`Verde ${numIt(ctrl.verde)} h su ${numIt(ctrl.obiettivo_verde)}`, ctrl.verde === ctrl.obiettivo_verde ? 'ok' : 'attesa', 'Ore di numero verde nella settimana, contro l\'obiettivo delle impostazioni'),
    chip(`Linee rosse ${ctrl.rosso} su ${ctrl.obiettivo_rosso}`, ctrl.rosso === ctrl.obiettivo_rosso ? 'ok' : 'attesa'),
    chip(`Reception ${ctrl.reception} su ${ctrl.obiettivo_reception}`, ctrl.reception === ctrl.obiettivo_reception ? 'ok' : 'attesa'),
    ctrl.oltre_tetto.length ? chip(`${ctrl.oltre_tetto.length} ${persone(ctrl.oltre_tetto.length)} sopra le ${numIt(controlli.tetto_ore_verde)} h`, 'no') : null,
    ctrl.doppioni.length ? chip(`${ctrl.doppioni.length} ${ctrl.doppioni.length === 1 ? 'incarico con' : 'incarichi con'} due persone`, 'no', 'Reception o linea rossa assegnata a due persone nella stessa fascia') : null,
    // gli obiettivi di partenza sono quelli di un ufficio di 15 persone: chi ne ha di meno li deve adattare
    quadra ? null : h('button', { type: 'button', class: 'link', onclick: () => apri('impostazioni') }, 'Cambia gli obiettivi')],
    tel ? null : h('span', { class: 'gr-quando' }, `Ogni ciclo si ripete uguale: un cambio qui vale per la settimana ${settimanaGriglia} di tutti i cicli.`));
  const dettagliAvvisi = avvisiQui.length ? h('details', { class: 'gr-dettagli no-stampa' }, h('summary', null, `Cosa non torna (${avvisiQui.length})`),
    h('ul', null, avvisiQui.map((a) => h('li', null, virgola(a.replace(`Settimana ${settimanaGriglia}: `, '')))))) : null;
  const legenda = h('div', { class: 'gr-legenda', 'aria-label': 'Legenda degli incarichi' },
    Object.entries({ VERDE: 'numero verde', 'VERDE-ROSSO': 'verde + linea rossa', RECEPTION: 'reception', SPORTELLO: 'sportello', ALTRO: 'altro' })
      .map(([t, d]) => h('span', { class: `incarico ${t}` }, h('span', { class: 'sigla' }, SIGLE[t.replace('-', ' ')]), d)));

  // menu «Altro»: tutto quello che non serve ogni minuto, con parole chiare
  const apriAltro = () => menuAzioni('Altro', [
    { testo: 'Annulla l\'ultima modifica', icona: 'annulla', conta: storiaGriglia.length || null, disabilitato: !storiaGriglia.length, azione: annullaUltima },
    null,
    ...(tel ? [] : [
      { testo: 'Stampa / PDF', icona: 'stampa', azione: () => controllaPoi(avvisiQui, () => window.print(), 'stampare') },
      { testo: 'Salva come immagine', icona: 'immagine', azione: () => salvaPng(tab) }]),
    { testo: 'Esporta in Excel', icona: 'scarica', azione: () => controllaPoi(controlli?.avvisi ?? [], esportaExcel, 'esportare') },
    { testo: 'Importa da Excel', icona: 'carica', file: { accept: '.xlsx', onchange: importaExcel } },
    { testo: 'Scarica il modello Excel vuoto', icona: 'documento', azione: scaricaModello },
    null,
    { testo: 'Segna un\'assenza', icona: 'calendario-x', azione: () => apri('richieste') },
    { testo: 'Scegli i sostituti di un giorno', icona: 'scambio', azione: () => apri('proposte') },
    null,
    { testo: 'Inizio del ciclo, obiettivi e chiusure', icona: 'impostazioni', azione: () => apri('impostazioni') },
    { testo: 'Come funziona', icona: 'aiuto', azione: aiutoBreve },
  ], { sotto: 'Per cambiare un solo giorno usa le assenze: la griglia è il modello che si ripete.' });

  if (!stato.operatori.length) {
    azioniPagina({ testo: 'Altro', icona: 'altro', azione: apriAltro });
    aggiungi(el, grigliaVuota());
    return;
  }

  const sceltaSettimana = (corto) => segmentato([1, 2, 3].map((n) => [n, corto ? `Sett. ${n}` : `Settimana ${n}${ciclo === cicloOggi && n === corrente ? ' (in corso)' : ''}`]), settimanaGriglia,
    (n) => { settimanaGriglia = n; vistaAdmin(); }, { etichetta: 'Settimana tipo', largo: corto });
  const quandoSett = lunVisto
    ? `${lunVisto === lunedi(oggi()) ? 'In corso' : lunVisto < lunedi(oggi()) ? 'Già passata' : 'In arrivo'}: ${intervalloBreve(lunVisto)}${lunVisto.slice(0, 4) === oggi().slice(0, 4) ? '' : ` ${lunVisto.slice(0, 4)}`}` : '';
  // menu dei cicli dell'anno: la griglia è sempre la stessa, cambiano le date (e si vedono le assenze di quelle settimane)
  const sceltaCiclo = conAncora ? h('select', { class: 'gr-ciclo', 'aria-label': 'Ciclo da guardare',
    onchange: (e) => { stato.cicloGriglia = Number(e.target.value); vistaAdmin(); } },
  cicliPerAnno().map(([anno, cicli]) => h('optgroup', { label: String(anno) }, cicli.map((n) => h('option', { value: n, selected: n === ciclo },
    `Ciclo ${numeroNellAnno(n)} · ${periodoCicloBreve(n)}${n === cicloOggi ? ' (in corso)' : ''}`))))) : null;
  const tornaOggi = ciclo === cicloOggi && settimanaGriglia === corrente ? null
    : bottone('Torna a oggi', { classe: 'piccolo', azione: () => { stato.cicloGriglia = null; settimanaGriglia = corrente ?? 1; stato.giornoMobile = undefined; vistaAdmin(); } });
  const cicloPassato = conAncora && piu(inizioCiclo(ciclo), 18) < oggi()
    ? avviso('info', 'Ciclo già passato', 'Qui vedi la griglia di oggi. Se nel frattempo è cambiata, com\'era lo dice «Mostra cambiamenti» dal computer.') : null;
  cicloPassato?.classList.add('compatto', 'no-stampa');

  // telefono: un giorno alla volta, con gli operatori in elenco e due blocchi grandi (mattina e pomeriggio) da toccare
  if (tel) {
    azioniPagina({ testo: 'Altro', icona: 'altro', azione: apriAltro });
    const g = Math.min(4, stato.giornoMobile ?? (evidenziaOggi ? giornoOggi : 0));
    const dataDi = (i) => (lunVisto ? piu(lunVisto, i) : null);
    const giorni = h('div', { class: 'gr-giorni', role: 'group', 'aria-label': 'Giorno della settimana' }, GIORNI.map((nome, i) => {
      const d = dataDi(i);
      const oggiQui = evidenziaOggi && i === giornoOggi;
      return h('button', { type: 'button', class: ['gr-giorno', oggiQui ? 'oggi' : '', d && chiuso(d) ? 'chiuso' : ''].filter(Boolean).join(' '), 'aria-pressed': String(i === g),
        'aria-label': `${nome}${d ? ` ${dataBreve(d)}` : ''}${oggiQui ? ', oggi' : ''}${d && chiuso(d) ? ', ufficio chiuso' : ''}`,
        onclick: () => { stato.giornoMobile = i; vistaAdmin(); } },
      h('span', { class: 'gr-giorno-nome' }, nome.slice(0, 3)), h('span', { class: 'gr-giorno-data' }, d ? dataBreve(d) : ''));
    }));
    const dataScelta = dataDi(g);
    const blocco = (o, f, gg = g) => {
      const chiave = `${o.id}|${gg}|${f}`;
      const c = mappa.get(chiave);
      const assente = assenti.has(chiave);
      const problemi = problemaCella(o, c, chiave);
      return h('button', { type: 'button', class: ['gr-blocco', c ? classeTipo(c) : 'vuota', assente ? 'assente' : '', problemi.length ? 'vincolo' : ''].filter(Boolean).join(' '),
        'aria-label': `${o.nome}, ${GIORNI[gg]} ${fasciaEstesa(f)}: ${descrivi(c)}${assente ? `, ${testoAssenza(assenti.get(chiave)).toLowerCase()}` : ''}${problemi.length ? `. Attenzione: ${problemi.join('; ')}` : ''}`,
        onclick: (ev) => modificaCella(ev.currentTarget, o, gg, f, c, assente ? assenti.get(chiave) : null) },
      h('span', { class: 'gr-fascia' }, f === 'M' ? 'Mattina' : 'Pomeriggio'),
      c ? h('span', { class: 'gr-incarico' }, h('span', { class: 'sigla', 'aria-hidden': 'true' }, SIGLE[c.tipo] ?? c.tipo), h('span', { class: 'gr-nome' }, nomeIncarico(c)), c.ore ? h('span', { class: 'ore' }, `${numIt(c.ore)} h`) : null)
        : h('span', { class: 'gr-libero' }, icona('piu'), 'Libero'),
      assente ? h('span', { class: 'gr-assenza' }, icona('calendario-x'), testoAssenza(assenti.get(chiave))) : null);
    };
    // due modi di guardare: un giorno con tutte le persone, oppure una persona con tutta la settimana
    const perPersona = stato.vistaTelefono === 'persona';
    const sceltaVista = segmentato([['giorno', 'Per giorno'], ['persona', 'Per persona']], perPersona ? 'persona' : 'giorno',
      (k) => { stato.vistaTelefono = k; vistaAdmin(); }, { etichetta: 'Come guardare la griglia', largo: true });
    if (perPersona) {
      const o = stato.operatori.find((x) => x.id === stato.personaTelefono) ?? stato.operatori[0];
      const ore = orePerOp.get(o.id) ?? 0;
      const scegli = h('select', { class: 'gr-ciclo', 'aria-label': 'Persona da guardare', onchange: (e) => { stato.personaTelefono = Number(e.target.value); vistaAdmin(); } },
        stato.operatori.map((x) => h('option', { value: x.id, selected: x.id === o.id }, x.nome)));
      const settimana = GIORNI.map((nome, i) => {
        const d = dataDi(i);
        return h('li', { class: 'gr-op' },
          h('div', { class: 'gr-op-testa' }, h('b', null, d ? dataLunga(d) : nome), d === oggi() ? badge('oggi', 'Oggi') : null,
            d && chiuso(d) ? Object.assign(badge('neutro', 'Chiuso'), { title: chiuso(d) }) : null),
          h('div', { class: 'gr-op-blocchi' }, blocco(o, 'M', i), blocco(o, 'P', i)));
      });
      aggiungi(el,
        h('div', { class: 'gr-comandi no-stampa' }, h('div', { class: 'gr-ciclo-riga' }, sceltaCiclo, tornaOggi), sceltaSettimana(true), h('div', { class: 'gr-quando' }, quandoSett), sceltaVista), cicloPassato, striscia,
        (celle || []).length ? null : grigliaVuota(),
        avvisiQui.length || !quadra ? [chips, dettagliAvvisi] : null,
        h('div', { class: 'gr-persona-scelta' }, avatar(o.nome), scegli, ore ? badge(ore > tetto ? 'no' : 'neutro', `Verde ${numIt(ore)} h`) : null),
        h('ul', { class: 'gr-elenco' }, settimana), avvisiQui.length || !quadra ? null : chips, legenda);
      return;
    }
    const righe = stato.operatori.map((o) => {
      const ore = orePerOp.get(o.id) ?? 0;
      return h('li', { class: 'gr-op', 'data-nome': o.nome.toLowerCase() },
        h('div', { class: 'gr-op-testa' }, avatar(o.nome), h('b', null, o.nome), ore ? badge(ore > tetto ? 'no' : 'neutro', `Verde ${numIt(ore)} h`) : null),
        h('div', { class: 'gr-op-blocchi' }, blocco(o, 'M'), blocco(o, 'P')));
    });
    const nessuno = h('p', { class: 'gr-nessuno', hidden: true }, 'Nessuna persona con questo nome.');
    const cerca = h('input', { type: 'search', class: 'gr-cerca', placeholder: 'Cerca una persona', 'aria-label': 'Cerca una persona', autocomplete: 'off', value: stato.cercaGriglia ?? '' });
    const filtra = () => {
      const q = cerca.value.trim().toLowerCase();
      stato.cercaGriglia = q;
      let visibili = 0;
      for (const r of righe) { r.hidden = Boolean(q) && !r.dataset.nome.includes(q); if (!r.hidden) visibili += 1; }
      nessuno.hidden = visibili > 0;
    };
    cerca.addEventListener('input', filtra);
    filtra();
    aggiungi(el,
      h('div', { class: 'gr-comandi no-stampa' }, h('div', { class: 'gr-ciclo-riga' }, sceltaCiclo, tornaOggi), sceltaSettimana(true), h('div', { class: 'gr-quando' }, quandoSett), sceltaVista, giorni), cicloPassato, striscia,
      (celle || []).length ? null : grigliaVuota(),
      // se qualcosa non torna lo dico subito, altrimenti i contatori stanno in fondo
      avvisiQui.length || !quadra ? [chips, dettagliAvvisi] : null,
      h('h2', { class: 'gr-titolo-giorno' }, dataScelta ? dataLunga(dataScelta) : GIORNI[g], dataScelta && dataScelta === oggi() ? badge('oggi', 'Oggi') : null),
      // totali del giorno scelto: ore di verde, linea rossa, reception
      (celle || []).length ? h('div', { class: 'gr-totale-giorno', 'aria-label': 'Totali del giorno' }, ['verde', 'rosso', 'reception'].map((k) => {
        const v = contoGiorno(totaliGiorno(celle, g), k);
        const b = badge(v.ok ? 'neutro' : 'attesa', `${{ verde: 'Verde', rosso: 'Linea rossa', reception: 'Reception' }[k]} ${v.testo}`, v.ok ? null : 'allerta');
        if (v.titolo) b.title = v.titolo;
        return b;
      })) : null,
      dataScelta && chiuso(dataScelta) ? avviso('info', 'Ufficio chiuso', chiuso(dataScelta)) : null,
      stato.operatori.length > 8 ? cerca : null,
      h('ul', { class: 'gr-elenco' }, righe), nessuno, avvisiQui.length || !quadra ? null : chips, legenda);
    return;
  }

  const interruttoreCambi = interruttore('Mostra cambiamenti', { acceso: cambiamenti, aiuto: null,
    // accendendolo guardo la settimana vera della settimana tipo che stavo vedendo (non quella di oggi)
    cambia: () => { stato.cambiamenti = !cambiamenti; if (!cambiamenti) stato.settimanaCambiamenti = lunVisto ?? undefined; else if (conAncora) stato.cicloGriglia = Math.max(0, cicloDi(lun)); stato.voceScelta = null; vistaAdmin(); } });
  const vaiSettimana = (d) => { stato.settimanaCambiamenti = d; stato.voceScelta = null; vistaAdmin(); };
  const sceltaPeriodo = h('select', { 'aria-label': 'Periodo delle modifiche alla settimana tipo', onchange: () => { stato.periodoModifiche = Number(sceltaPeriodo.value); vistaAdmin(); } },
    Object.entries(PERIODI_MODIFICHE).map(([k, t]) => h('option', { value: k, selected: k === periodo }, `Modifiche: ${t}`)));
  const barra = h('div', { class: 'gr-barra no-stampa' },
    cambiamenti ? h('span', { class: 'gr-sett-nav', role: 'group', 'aria-label': 'Settimana' },
      bottone('Settimana precedente', { icona: 'chevron-sinistra', soloIcona: true, azione: () => vaiSettimana(piu(lun, -7)) }),
      h('span', { class: 'periodo' }, `${fmt(lun)} – ${fmt(piu(lun, 4))}`),
      bottone('Settimana successiva', { icona: 'chevron-destra', soloIcona: true, azione: () => vaiSettimana(piu(lun, 7)) }),
      bottone('Questa settimana', { azione: () => vaiSettimana(lunedi(oggi())) })) : [sceltaCiclo, sceltaSettimana(false), tornaOggi],
    h('span', { class: 'gr-quando' }, cambiamenti ? `Settimana tipo ${settimanaGriglia}` : quandoSett),
    h('span', { class: 'gr-spazio' }),
    cambiamenti ? sceltaPeriodo : null,
    interruttoreCambi,
    bottone('Annulla', { icona: 'annulla', classe: 'discreto', disabilitato: !storiaGriglia.length, titolo: 'Annulla ultima modifica (Ctrl+Z)', azione: annullaUltima }),
    h('button', { type: 'button', 'data-gr': 'altro', onclick: apriAltro }, icona('altro'), 'Altro'));
  azioniPagina({ testo: 'Stampa / PDF', icona: 'stampa', primario: true, azione: () => controllaPoi(avvisiQui, () => window.print(), 'stampare') });
  // filtri per categoria (fanno anche da legenda dei colori) e scelta delle frecce
  const conta = (c) => cambi.voci.filter((v) => v.cat === c).length;
  const chipCat = Object.entries(CATEGORIE_CAMBI).filter(([c]) => conta(c)).map(([c, nome]) => h('button', {
    type: 'button', class: `chip-cat ${c}`, 'data-cat': c, 'aria-pressed': 'true', title: `Mostra o nascondi: ${nome.toLowerCase()}`,
    onclick: () => { stato.catCambi = { ...stato.catCambi, [c]: !catAttiva(c) }; aggiornaCambi(); },
  }, h('span', { class: `pallino ${c}` }), nome, h('span', { class: 'n' }, conta(c))));
  const segFrecce = cambi.frecceTot ? Object.entries(MODI_FRECCE).map(([m, t]) => h('button', { type: 'button', 'data-modo': m, 'aria-pressed': 'false',
    onclick: () => { stato.frecce = m; aggiornaCambi(); } }, t)) : [];
  const banner = h('div', { class: 'selezione no-stampa', 'aria-live': 'polite' });
  const barraFiltri = cambiamenti ? (cambi.voci.length
    ? h('div', { class: 'gr-barra gr-filtri no-stampa' }, h('span', { class: 'etichetta-filtro' }, 'Mostra'), chipCat,
      segFrecce.length ? h('span', { class: 'frecce-modo' }, h('span', { class: 'etichetta-filtro' }, 'Frecce'), h('span', { class: 'segmentato', role: 'group', 'aria-label': 'Quali frecce disegnare' }, segFrecce)) : null)
    : avviso('info', 'Nessun cambiamento in questa settimana', 'Non ci sono assenze con incarichi da coprire né modifiche alla settimana tipo nel periodo scelto.')) : null;
  if (barraFiltri?.classList.contains('avviso')) barraFiltri.classList.add('compatto', 'no-stampa');

  // in fondo alla griglia i totali di ogni giorno: ore di verde, linee rosse e reception
  const totali = GIORNI.map((_, g) => totaliGiorno(celle, g));
  const rigaTotale = (nome, k) => h('tr', null,
    h('th', { scope: 'row', 'data-png': nome }, nome),
    totali.map((t, g) => {
      const v = contoGiorno(t, k);
      return h('td', { colspan: 2, class: ['num', 'inizio-giorno', v.ok ? '' : 'oltre', evidenziaOggi && g === giornoOggi ? 'oggi' : ''].filter(Boolean).join(' '),
        'data-png': v.testo, title: v.titolo }, v.testo);
    }),
    h('td', { class: 'num', title: 'Totale della settimana' }, k === 'verde' ? numIt(totali.reduce((s, t) => s + t.verde, 0)) : String(totali.reduce((s, t) => s + t[k], 0))));
  const piedeTotali = () => h('tfoot', { class: 'gr-totali' }, rigaTotale('Verde del giorno', 'verde'), rigaTotale('Linee rosse', 'rosso'), rigaTotale('Reception', 'reception'));

  tab = h('table', { id: 'tabella-griglia', class:`dati griglia${cambiamenti ? ' con-cambi' : ''}`, role: 'grid', 'aria-label': `Griglia settimana tipo ${settimanaGriglia}` },
    h('caption', { class: 'solo-stampa' }, cambiamenti ? `Settimana dal ${fmt(lun)} al ${fmt(piu(lun, 4))} (settimana tipo ${settimanaGriglia}) con i cambiamenti` : `Settimana tipo ${settimanaGriglia}${lunVisto ? ` · ciclo ${numeroNellAnno(ciclo)} del ${inizioCiclo(ciclo).slice(0, 4)}: ${intervalloBreve(lunVisto)} ${lunVisto.slice(0, 4)}` : ''}`),
    h('thead', null,
      h('tr', null, h('th', { rowspan: 2, scope: 'col', class: 'gr-col-nome', 'data-png': 'Operatore' }, 'Operatore'),
        GIORNI.map((nome, i) => {
          const d = lunVisto ? piu(lunVisto, i) : null;
          return h('th', { colspan: 2, scope: 'colgroup', class: ['inizio-giorno', evidenziaOggi && i === giornoOggi ? 'oggi' : '', d && chiuso(d) ? 'chiuso-giorno' : ''].filter(Boolean).join(' '),
            'data-png': `${nome}${d ? ` ${dataBreve(d)}` : ''}`, title: d && chiuso(d) ? `Ufficio chiuso: ${chiuso(d)}` : null },
          h('span', { class: 'gr-giorno-th' }, nome), d ? h('span', { class: 'data-giorno' }, dataBreve(d)) : null);
        }),
        h('th', { rowspan: 2, scope: 'col', class: 'num', 'data-png': 'Verde ore' }, 'Verde ore')),
      h('tr', null, GIORNI.flatMap((_, i) => ['M', 'P'].map((f) => h('th', { scope: 'col', class: ['gr-fascia-th', f === 'M' ? 'inizio-giorno' : '', evidenziaOggi && i === giornoOggi ? 'oggi' : ''].filter(Boolean).join(' '), 'data-png': f, title: fasciaEstesa(f) }, f))))),
    h('tbody', null, stato.operatori.map((o, r) => {
      const ore = orePerOp.get(o.id) ?? 0;
      const av = avatar(o.nome); av.classList.add('piccolo');
      return h('tr', null, h('th', { scope: 'row', 'data-png': o.nome }, h('span', { class: 'gr-persona' }, av, h('span', { class: 'gr-persona-nome', title: o.nome }, o.nome))),
        GIORNI.flatMap((_, g) => ['M', 'P'].map((f, k) => {
          const chiave = `${o.id}|${g}|${f}`;
          const c = mappa.get(chiave);
          const assente = assenti.has(chiave);
          const segni = cambi.segni.get(chiave) || [];
          const problemi = problemaCella(o, c, chiave);
          const chiusa = lunVisto && chiuso(piu(lunVisto, g));
          const td = h('td', {
            class: ['cella', c ? classeTipo(c) : 'vuota', f === 'M' ? 'inizio-giorno' : '', evidenziaOggi && g === giornoOggi ? 'oggi' : '', chiusa ? 'chiuso-giorno' : '', assente ? 'assente' : '', cambi.cambiate.has(chiave) ? 'cambiata' : '', problemi.length ? 'vincolo' : ''].filter(Boolean).join(' '),
            role: 'gridcell', tabindex: '-1', 'data-k': chiave, 'data-r': r, 'data-c': g * 2 + k, 'data-png': c ? testoCella(c) : '', draggable: c ? 'true' : null,
            'aria-label': `${o.nome}, ${GIORNI[g]} ${fasciaEstesa(f)}: ${descrivi(c)}${assente ? `, ${testoAssenza(assenti.get(chiave)).toLowerCase()}` : ''}${problemi.length ? `. Attenzione: ${problemi.join('; ')}` : ''}${segni.map((s) => `, ${s.titolo ?? s.testo}`).join('')}`,
            title: [c ? `${descrivi(c)}` : '', assente ? testoAssenza(assenti.get(chiave)) : '', ...problemi.map((x) => `Attenzione: ${x}`), cambi.cambiate.get(chiave) ?? ''].filter(Boolean).join('\n') || null,
            onclick: () => modificaCella(td, o, g, f, c, assente ? assenti.get(chiave) : null),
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
          c ? h('span', { class: 'contenuto' },
            h('span', { class: 'gr-riga' }, h('span', { class: 'sigla', 'aria-hidden': 'true' }, SIGLE[c.tipo] ?? c.tipo), c.ore ? h('span', { class: 'ore' }, `${numIt(c.ore)} h`) : null),
            h('span', { class: 'gr-nome' }, nomeBreve(c))) : null,
          assente ? h('span', { class: 'gr-assenza' }, testoAssenza(assenti.get(chiave))) : null,
          segni.map((s) => h('button', { type: 'button', class: `pill ${s.cat}`, 'data-voce': s.voce, 'data-cat': s.cat, title: s.titolo ?? s.testo, 'aria-pressed': 'false',
            onclick: (e) => { e.stopPropagation(); scegli(s.voce); },
            onmouseenter: () => anteprima(s.voce), onmouseleave: () => anteprima(null),
            onfocus: () => anteprima(s.voce), onblur: () => anteprima(null) }, s.testo)));
          td.dati = { o, g, f, c, assente: assente ? assenti.get(chiave) : null };
          return td;
        })),
        h('td', { class: `num${ore > tetto ? ' oltre' : ''}`, title: ore > tetto ? `Oltre il massimo di ${numIt(tetto)} h` : null }, ore ? numIt(ore) : '0'));
    })), piedeTotali());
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
      e.preventDefault(); modificaCella(td, td.dati.o, td.dati.g, td.dati.f, td.dati.c, td.dati.assente);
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
    for (const b of chipCat) b.setAttribute('aria-pressed', String(catAttiva(b.dataset.cat)));
    for (const b of segFrecce) b.setAttribute('aria-pressed', String(modoFrecce() === b.dataset.modo));
    banner.className = `selezione no-stampa${sel ? ' attiva' : ''}`;
    banner.replaceChildren(...(sel
      ? [h('span', { class: `pallino ${sel.cat}` }), h('span', { class: 'testo-sel' }, `${sel.data ? `${dataLunga(sel.data)}, ` : `${GIORNI[sel.giorno]}, `}${fasciaEstesa(sel.fascia)}: ${sel.testo}`),
        sel.cat === 'attesa' ? bottone('Decidi', { icona: 'chevron-destra', classe: 'primario piccolo', azione: () => { stato.dataProposte = sel.data; apri('proposte'); } }) : null,
        bottone('Chiudi', { icona: 'chiudi', classe: 'discreto piccolo', titolo: 'Togli la selezione', azione: () => scegli(sel.id) })]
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

  aggiungi(el, striscia, (celle || []).length ? null : grigliaVuota(), barra, cambiamenti ? null : cicloPassato, barraFiltri, chips, dettagliAvvisi,
    cambiamenti && cambi.voci.length ? banner : null, contenitore,
    h('div', { class: 'gr-piede' }, legenda,
      h('span', { class: 'aiuto no-stampa' }, 'Clic o Invio su una cella per modificarla · trascina per copiare · frecce per spostarti · Canc per svuotare · Ctrl+Z per annullare')),
    elenco);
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
      voci.push(v); segna(kA, v, { testo: 'Scoperto', titolo: v.testo });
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
    const v = { id: `c${c.id}`, cat: 'sost', giorno: g, data: c.data, fascia: c.fascia, celle: [kA], frecce: [], testo: `${c.assente} assente, ${cosaTxt(c)}: sostituito da ${chi}` };
    segna(kA, v, { testo: sost.length === 1 ? `Sostituto ${sost[0].nome}` : `${sost.length} sostituti`, titolo: `Sostituito da: ${chi}` });
    for (const s of sost) {
      const kB = `${s.id}|${g}|${c.fascia}`;
      v.celle.push(kB);
      segna(kB, v, { testo: `In più ${s.parti.join(' + ')}`, titolo: `Sostituisce ${c.assente}: ${s.parti.join(' + ')}` });
      if (kB !== kA) v.frecce.push({ da: kA, a: kB, tipo: 'sost' });
    }
    voci.push(v);
  }
  for (const x of sett?.da_decidere || []) {
    const g = giornoDi(x.data), k = `${x.operatore_assente_id}|${g}|${x.fascia}`;
    const v = { id: `d${x.data}|${k}`, cat: 'attesa', giorno: g, data: x.data, fascia: x.fascia, celle: [k], frecce: [], testo: `${x.assente} assente, ${cosaTxt(x)}: da decidere` };
    voci.push(v); segna(k, v, { testo: 'Da decidere', titolo: v.testo });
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
    const titolo = `Prima: ${m.prima ? cosaTxt(m.prima) : 'vuota'}, ora: ${m.dopo ? cosaTxt(m.dopo) : 'vuota'} (${info})`;
    const cosa = m.a ? `${cosaTxt(m.prima)} spostato da ${nomeOp(m.operatore_id)} a ${nomeOp(m.a)}` : `${nomeOp(m.operatore_id)}: da ${m.prima ? cosaTxt(m.prima) : 'vuota'} a ${m.dopo ? cosaTxt(m.dopo) : 'vuota'}`;
    const v = { id: `m${m.ts}|${k}`, cat: 'modifica', giorno: m.giorno, fascia: m.fascia, celle: [k], frecce: [], testo: `${cosa} (${info})` };
    cambiate.set(k, titolo);
    if (m.prima && !m.dopo) segna(k, v, { testo: m.a ? `Passa a ${nomeOp(m.a)}` : 'Tolto', titolo });
    else if (!m.prima) segna(k, v, { testo: 'Nuovo', titolo });
    else segna(k, v, { testo: `Era ${breve(m.prima)}${m.a ? `, passa a ${nomeOp(m.a)}` : ''}`, titolo });
    if (m.dest) {
      const kB = chiave(m.dest);
      v.celle.push(kB); v.frecce.push({ da: k, a: kB, tipo: 'sposta' });
      cambiate.set(kB, titolo);
      segna(kB, v, { testo: `Da ${nomeOp(m.operatore_id)}`, titolo });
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

const SUGGERIMENTI_CELLA = { SPORTELLO: 'es. Codroipo', RECEPTION: 'facoltativo, es. 2', ALTRO: 'es. Formazione' };
// modifica di una cella: foglio dal basso sul telefono, piccola finestra accanto alla cella sul computer
function modificaCella(origine, o, giorno, fascia, c, assenza = null) {
  let tipo = c?.tipo ?? '';
  let scrittoDaMe = false;
  const eti = h('input', { value: c?.etichetta && c.etichetta !== c.tipo ? c.etichetta : '', maxlength: 60, autocomplete: 'off' });
  eti.addEventListener('input', () => { scrittoDaMe = true; });
  const ore = h('input', { type: 'number', step: '0.5', min: '0', inputmode: 'decimal', value: c?.ore || '' });
  const cEti = campo('Dettaglio', eti, { aiuto: 'Il comune, il numero della reception…' });
  const cOre = campo('Ore di verde', ore);
  ore.addEventListener('input', () => { cOre.errore(''); aggiorna(); });
  const rapide = h('div', { class: 'gr-rapide', role: 'group', 'aria-label': 'Ore più comuni' }, [1.5, 3].map((n) => h('button', { type: 'button', onclick: () => { ore.value = n; cOre.errore(''); aggiorna(); } }, `${numIt(n)} h`)));
  const bloccoOre = h('div', { class: 'gr-ore' }, cOre, rapide);
  const scelte = h('div', { class: 'gr-scelte', role: 'group', 'aria-label': 'Incarico' });
  const cambiaTipo = (t) => {
    tipo = t;
    // cambiando tipo la scritta del tipo di prima non vale più (resta solo quella che ho appena scritto io)
    if (!scrittoDaMe) eti.value = '';
    if (t.startsWith('VERDE') && !(Number(ore.value) > 0)) ore.value = 1.5;
    aggiorna();
  };
  function aggiorna() {
    scelte.replaceChildren(...[['', 'Libero'], ...TIPI.map((t) => [t, NOMI_TIPO[t]])].map(([t, nome]) => h('button', { type: 'button', class: `gr-scelta ${t.replace(' ', '-')}`, 'aria-pressed': String(t === tipo), onclick: () => cambiaTipo(t) },
      t ? h('span', { class: 'sigla', 'aria-hidden': 'true' }, SIGLE[t]) : null, nome, t === tipo ? icona('spunta') : null)));
    cEti.hidden = !tipo || tipo.startsWith('VERDE');
    bloccoOre.hidden = !tipo.startsWith('VERDE');
    eti.placeholder = SUGGERIMENTI_CELLA[tipo] ?? '';
    [...rapide.children].forEach((b, i) => b.setAttribute('aria-pressed', String(Number(ore.value) === [1.5, 3][i])));
  }
  aggiorna();
  const d = h('dialog', { class: 'popover gr-pop', 'aria-label': `Modifica ${o.nome}, ${GIORNI[giorno]} ${fasciaEstesa(fascia)}` },
    h('form', { onsubmit: (ev) => {
      ev.preventDefault();
      let nuovo = null;
      if (tipo) {
        const n = Number(String(ore.value).replace(',', '.'));
        if (tipo.startsWith('VERDE') && !(n > 0)) { cOre.errore('Scrivi quante ore, per esempio 1,5.'); ore.focus(); return; }
        nuovo = { tipo, etichetta: cEti.hidden ? tipo : (eti.value.trim() || tipo), ore: tipo.startsWith('VERDE') ? n : 0 };
      }
      d.close();
      salvaCella(o, giorno, fascia, c, nuovo);
    } },
    h('h3', null, o.nome),
    h('p', { class: 'gr-pop-sotto' }, `${GIORNI[giorno]} ${fasciaEstesa(fascia)} · vale per tutte le settimane tipo ${settimanaGriglia}`),
    assenza !== null ? avviso('attenzione', testoAssenza(assenza), 'In quella fascia c\'è un\'assenza: cambiare la cella cambia gli incarichi da coprire.') : null,
    scelte, cEti, bloccoOre,
    h('div', { class: 'riga' }, h('button', { class: 'primario', type: 'submit' }, 'Salva'),
      c ? h('button', { type: 'button', onclick: () => { d.close(); salvaCella(o, giorno, fascia, c, null); } }, 'Svuota') : null,
      c ? h('button', { type: 'button', onclick: () => { d.close(); copiaIn(o, giorno, fascia, c); } }, icona('copia'), 'Copia in…') : null,
      h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  d.querySelector('.avviso')?.classList.add('compatto');
  d.addEventListener('click', (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
  d.addEventListener('close', () => { d.remove(); if (origine.isConnected) origine.focus(); });
  mostraModale(d);
  if (!mobile()) {
    const r = origine.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.left, innerWidth - d.offsetWidth - 8));
    let y = r.bottom + 4;
    if (y + d.offsetHeight > innerHeight - 8) y = Math.max(8, r.top - d.offsetHeight - 4);
    d.style.left = `${x}px`; d.style.top = `${y}px`;
  }
  scelte.querySelector('[aria-pressed="true"]')?.focus();
}

// copia l'incarico di una cella in altre fasce della stessa persona (sul telefono sostituisce il trascinamento)
function copiaIn(o, giorno, fascia, c) {
  const scelte = new Set();
  const k = (g, f) => `${g}|${f}`;
  const invio = h('button', { class: 'primario', type: 'button' });
  const griglia = h('div', { class: 'gr-copia' });
  const disegna = () => {
    griglia.replaceChildren(...['M', 'P'].map((f) => h('div', { class: 'gr-copia-riga' }, h('span', { class: 'gr-copia-fascia' }, f === 'M' ? 'Mattina' : 'Pomeriggio'),
      GIORNI.map((nome, g) => h('button', { type: 'button', disabled: g === giorno && f === fascia, 'aria-pressed': String(scelte.has(k(g, f))), 'aria-label': `${nome} ${fasciaEstesa(f)}`,
        onclick: () => { if (scelte.has(k(g, f))) scelte.delete(k(g, f)); else scelte.add(k(g, f)); disegna(); } }, nome.slice(0, 3))))));
    invio.disabled = !scelte.size;
    invio.textContent = scelte.size ? `Copia in ${scelte.size} ${scelte.size === 1 ? 'casella' : 'caselle'}` : 'Scegli dove copiare';
  };
  disegna();
  const d = dialogo(`Copia ${descrivi(c).toLowerCase()}`,
    h('p', { class: 'gr-pop-sotto' }, `Per ${o.nome}. Parti da ${GIORNI[giorno].toLowerCase()} ${fasciaEstesa(fascia)}: scegli le altre fasce.`),
    griglia,
    h('div', { class: 'riga' }, h('button', { type: 'button', onclick: () => { for (let g = 0; g < 5; g++) if (g !== giorno) scelte.add(k(g, fascia)); disegna(); } }, `Tutti i giorni, ${fasciaEstesa(fascia)}`)),
    h('div', { class: 'riga' }, invio, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla')));
  invio.onclick = async () => {
    invio.disabled = true;
    d.close();
    let fatte = 0;
    for (const chiave of scelte) {
      const [g, f] = chiave.split('|');
      if (await salvaCella(o, Number(g), f, celleCorrenti.get(`${o.id}|${g}|${f}`), { tipo: c.tipo, etichetta: c.etichetta, ore: c.ore }, false, true)) fatte += 1;
    }
    messaggio(`Copiato in ${fatte} ${fatte === 1 ? 'casella' : 'caselle'}. Vale per tutte le settimane tipo ${settimanaGriglia}.`, false, 5000);
    await vistaAdmin();
  };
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
  if (!(await conferma('L\'importazione sostituisce le settimane tipo presenti nel file e crea gli operatori che mancano.', { titolo: 'Importo il file?', ok: 'Importa' }))) { ev.target.value = ''; return; }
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
  const quante = (t) => r.differenze.filter((x) => x.tipo === t).length;
  const etichetta = { aggiunta: ['ok', 'nuova', 'spunta'], modificata: ['attesa', 'modificata', 'modifica'], rimossa: ['no', 'rimossa', 'cestino'] };
  const mostrate = r.differenze.slice(0, 200);
  const d = dialogo('Importazione completata',
    h('p', { class: 'gr-pop-sotto' }, `Settimane tipo: ${r.settimane.join(', ')}`),
    h('div', { class: 'gr-chips' }, badge('neutro', `${r.celle} celle lette`), badge('ok', `${quante('aggiunta')} nuove`), badge('attesa', `${quante('modificata')} modificate`), badge('no', `${quante('rimossa')} rimosse`)),
    r.differenze.length
      ? h('div', { class: 'scorri' }, tabella(['Sett.', { t: 'Operatore', telefono: 'titolo' }, 'Giorno', 'Fascia', 'Prima', 'Dopo', 'Esito'],
        mostrate.map((x) => h('tr', null, h('td', null, x.settimana), h('td', null, nomeOp(x.operatore_id)), h('td', null, GIORNI[x.giorno]), h('td', null, x.fascia),
          h('td', null, x.prima || '-'), h('td', null, x.dopo || '-'), h('td', null, badge(...etichetta[x.tipo])))), '', { schede: true }))
      : h('p', null, 'Il file è identico alla tabella già presente: nessuna differenza.'),
    r.differenze.length > mostrate.length ? h('p', { class: 'aiuto' }, `Qui ne vedi ${mostrate.length}, ce ne sono altre ${r.differenze.length - mostrate.length}.`) : null,
    r.operatori_creati?.length ? avviso('ok', `Creati ${r.operatori_creati.length} operatori nuovi`, `${r.operatori_creati.slice(0, 6).join(', ')}${r.operatori_creati.length > 6 ? '…' : ''}. Puoi cambiare nomi e codici in Persone.`) : null,
    r.avvisi.length ? avviso('attenzione', 'Da controllare', r.avvisi.join(' ')) : null,
    h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => d.close() }, 'Chiudi')));
}

// totali di un giorno della settimana tipo, solo per chi è in griglia
function totaliGiorno(celle, g) {
  const inGriglia = new Set(stato.operatori.map((o) => o.id));
  const qui = (celle || []).filter((c) => c.giorno === g && inGriglia.has(c.operatore_id));
  return {
    verde: qui.filter((c) => c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO').reduce((t, c) => t + c.ore, 0),
    rosso: qui.filter((c) => c.tipo === 'VERDE ROSSO').length,
    reception: qui.filter((c) => c.tipo === 'RECEPTION').length,
  };
}

// testo di un totale del giorno. Con 5 linee rosse (o reception) a settimana ce ne vuole una al giorno: se non è così lo scrivo.
function contoGiorno(t, k) {
  if (k === 'verde') return { testo: `${numIt(t.verde)} h`, ok: true };
  const settimanali = k === 'rosso' ? stato.imp.rosso_settimanali : stato.imp.reception_settimanali;
  const atteso = settimanali > 0 && Number.isInteger(settimanali / 5) ? settimanali / 5 : null;
  const n = t[k];
  const cosa = k === 'rosso' ? 'linea rossa' : 'reception';
  if (atteso == null || n === atteso) return { testo: String(n), ok: true };
  if (n < atteso) return { testo: `${n} · ${atteso - n === 1 ? 'manca' : `mancano ${atteso - n}`}`, ok: false, titolo: `Ci vuole ${atteso === 1 ? `una ${cosa}` : `${atteso} ${cosa}`} al giorno` };
  return { testo: `${n} · ${n - atteso === 1 ? 'una' : n - atteso} di troppo`, ok: false, titolo: `Ci vuole ${atteso === 1 ? `una ${cosa}` : `${atteso} ${cosa}`} al giorno` };
}

// immagine della griglia: testo semplice su bianco, leggibile anche stampata
function salvaPng(tab) {
  const righe = [...tab.rows].map((r) => [...r.cells].map((c) => c.dataset.png ?? c.textContent.trim()));
  const L = 140, A = 30;
  const cv = document.createElement('canvas');
  cv.width = Math.max(...righe.map((r) => r.length)) * L; cv.height = righe.length * A;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.font = '13px sans-serif'; g.strokeStyle = '#999'; g.fillStyle = '#000';
  righe.forEach((r, y) => r.forEach((t, x) => { g.strokeRect(x * L, y * A, L, A); g.fillText(t.slice(0, 22), x * L + 6, y * A + 19); }));
  cv.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `settimana-tipo-${settimanaGriglia}.png` }); document.body.append(a); a.click(); a.remove(); });
}
