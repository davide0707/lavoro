'use strict';
// coordinamento: registro delle modifiche

// ogni voce del registro in italiano semplice, con una categoria per filtrare
const CATEGORIE_REGISTRO = { assenze: 'Assenze', sostituzioni: 'Sostituzioni', griglia: 'Griglia', gestione: 'Persone e impostazioni', coordinatori: 'Coordinatori', accessi: 'Accessi e sicurezza' };
const ICONE_REGISTRO = { assenze: 'calendario', sostituzioni: 'scambio', griglia: 'griglia', gestione: 'impostazioni', coordinatori: 'utente', accessi: 'lucchetto' };
const NOMI_IMPOSTAZIONI = { massimale_assenti: 'massimo di assenti', tetto_ore_verde: 'ore di verde a testa', ore_minime_verde: 'ore minime a persona', ore_verde_settimanali: 'ore di verde a settimana', rosso_settimanali: 'linee rosse a settimana', reception_settimanali: 'reception a settimana', ancora_ciclo: 'inizio del ciclo' };
function descriviRegistro(azione, d) {
  const nome = (id) => (id != null ? nomeOp(id) : 'una persona');
  const giorni = (l) => descriviGiorni(l || []).join(' + ');
  const cella = (c) => (c?.tipo ? cosaTxt(c) : 'vuota');
  const nota = (t) => (t ? ` · ${t}` : '');
  const giorno = (data) => (data ? dataFrase(data) : '');
  const quando = (data, tipo) => `${giorno(data)}${tipo ? `, ${SC_QUANDO_FRASE[tipo] ?? ''}` : ''}`;
  const livelloTxt = (l) => (SC_LIVELLI[l] ?? 'coordinatore').replace('Coordinatore', 'coordinatore');
  const x = {
    login: ['accessi', 'Accesso al sito'],
    login_fallito: ['accessi', `Password sbagliata${d.tentativi ? ` (tentativo ${d.tentativi} di 5)` : ''}`, 'attesa'],
    account_bloccato: ['accessi', 'Accesso bloccato per 15 minuti dopo troppi tentativi sbagliati', 'no'],
    mfa_ok: ['accessi', 'Verifica a due passaggi completata'],
    mfa_fallita: ['accessi', 'Codice della verifica a due passaggi sbagliato', 'attesa'],
    admin_creato: ['accessi', `Creato l'accesso del Coordinatore assoluto «${d.login}»`],
    password_reimpostata: ['accessi', d.coordinatore ? `Un ${livelloTxt(d.livello)} ha scelto una nuova password` : `${nome(d.operatore_id)} ha scelto una nuova password`],
    password_reimpostata_admin: ['accessi', `Cambiata la password del coordinatore «${d.login}»`, 'attesa'],
    invito_creato: ['accessi', `Creato l'invito per ${nome(d.operatore_id)}`],
    invito_reimpostazione: ['accessi', `Creato un invito per ridare l'accesso a ${nome(d.operatore_id)}`],
    operatore_registrato: ['accessi', `${nome(d.operatore_id)} ha completato la registrazione`],
    operatore_creato: ['gestione', `Aggiunta ${nome(d.id)} ai turni (codice ${d.codice})`],
    operatore_modificato: ['gestione', `Modificati i dati di ${nome(d.id)}${d.in_rotazione === false ? ' · fuori dalla rotazione' : ''}`],
    impostazioni_modificate: ['gestione', `Impostazioni cambiate: ${Object.keys(d.dopo || {}).map((k) => `${NOMI_IMPOSTAZIONI[k] || k} da ${d.prima?.[k] ?? '?'} a ${d.dopo[k]}`).join(', ')}`],
    assenza_richiesta: ['assenze', `${nome(d.operatore_id)} ha chiesto un'assenza: ${quando(d.data, d.tipo)}${nota(d.motivo ? `motivo: ${d.motivo}` : '')}${d.oltre_massimale ? ' · oltre il massimo di assenti' : ''}`],
    assenza_approvata: ['assenze', `Approvata l'assenza di ${nome(d.operatore_id)}: ${giorni(d.giorni)}${d.oltre_massimale ? ' (oltre il massimo di assenti)' : ''}${nota(d.motivazione ? `nota: ${d.motivazione}` : '')}`],
    assenza_rifiutata: ['assenze', `Rifiutata la richiesta di ${nome(d.operatore_id)}: ${giorni(d.giorni)}${nota(d.motivazione ? `motivo: ${d.motivazione}` : '')}`, 'attesa'],
    assenza_annullata: ['assenze', `${nome(d.operatore_id)} ha annullato o ritirato l'assenza: ${quando(d.data, d.tipo)}`],
    assenza_annullata_admin: ['assenze', `Annullata dal coordinamento l'assenza di ${nome(d.operatore_id)}: ${quando(d.data, d.tipo)}`],
    assenza_inserita_admin: ['assenze', `Inserita dal coordinamento l'assenza di ${nome(d.operatore_id)}: ${quando(d.data, d.tipo)}${nota(d.motivo)}`],
    assenza_oltre_massimale_autorizzata: ['assenze', `Inserita oltre il massimo di assenti l'assenza di ${nome(d.operatore_id)}: ${giorno(d.data)}${nota(d.motivazione ? `motivazione: ${d.motivazione}` : '')}`, 'attesa'],
    chiusura_aggiunta: ['gestione', `Segnata la chiusura dell'ufficio: ${giorno(d.data)}${nota(d.motivo)}${d.decisioni_tolte ? ` · ${d.decisioni_tolte} sostituzioni annullate` : ''}`],
    chiusura_tolta: ['gestione', `Tolta la chiusura dell'ufficio: ${giorno(d.data)}`],
    operatore_disattivato: ['gestione', `Disattivata ${nome(d.id)}${d.decisioni_tolte ? ` · ${d.decisioni_tolte} sostituzioni tornate da decidere` : ''}`, 'attesa'],
    operatore_riattivato: ['gestione', `Riattivata ${nome(d.id)}`],
    dati_demo_creati: ['gestione', `Creati dati di prova: ${d.operatori} persone, ${d.celle} incarichi`],
    configurazione_salvata: ['gestione', 'Salvata la configurazione in un file'],
    configurazione_ripristinata: ['gestione', `Ripristinata la configurazione salvata il ${d.salvata_il ? quandoTs(d.salvata_il) : '?'}: ${d.operatori} persone, ${d.incarichi} incarichi, ${d.assenze} assenze`, 'no'],
    dati_svuotati: ['gestione', `Tolto tutto: ${d.operatori} persone, ${d.incarichi} incarichi, ${d.assenze} assenze${d.impostazioni_iniziali ? ' (e impostazioni iniziali)' : ''}`, 'no'],
    invito_coordinatore: ['coordinatori', `Creato l'invito per il Coordinatore relativo ${d.nome ?? ''}${d.login ? ` (nome utente ${d.login})` : ''}${{ fuori: ' · resta fuori dai turni', nuovo: ' · entrerà nei turni', esistente: ' · è già nei turni' }[d.calendario] ?? ''}`.replace('  ', ' ')],
    invito_coordinatore_annullato: ['coordinatori', 'Annullato un invito per il Coordinatore relativo'],
    invito_reimpostazione_coordinatore: ['coordinatori', `Creato un codice per ridare l'accesso al coordinatore «${d.login ?? ''}»`, 'attesa'],
    coordinatore_registrato: ['coordinatori', `${d.nome ?? 'Il coordinatore'} ha completato la registrazione come ${SC_LIVELLI[d.livello] ?? 'coordinatore'}`],
    coordinatore_disattivato: ['coordinatori', `Disattivato il coordinatore «${d.login ?? ''}»${d.uscito_dai_turni ? ' · è uscito dai turni' : ''}`, 'attesa'],
    coordinatore_riattivato: ['coordinatori', `Riattivato il coordinatore «${d.login ?? ''}»`],
    coordinatore_nei_turni: ['coordinatori', `${nome(d.operatore_id)} (coordinatore) partecipa ai turni${d.creato ? ' · aggiunta una riga nuova nella griglia' : ''}`],
    coordinatore_fuori_dai_turni: ['coordinatori', `${nome(d.operatore_id)} (coordinatore) non partecipa più ai turni${d.motivo === 'ripristino' ? ' · per un ripristino da file' : ''}`],
    operatore_promosso: ['coordinatori', `${d.nome ?? d.login ?? 'Un operatore'} ora è coordinatore relativo (prima era operatore)`],
    coordinatore_rinominato: ['coordinatori', `Il coordinatore «${d.prima ?? ''}» ora si chiama «${d.dopo ?? ''}»`],
    avvisi_letti: ['assenze', `Il coordinamento ha visto ${(d.ids || []).length} ${(d.ids || []).length === 1 ? 'avviso' : 'avvisi'} di annullamento`],
    notifiche_lette: ['sostituzioni', `${nome(d.operatore_id)} ha visto ${(d.ids || []).length === 1 ? 'un avviso' : `${(d.ids || []).length} avvisi`}`],
    assenza_segnata: ['assenze', `Assenza segnata (versione precedente): ${giorno(d.data)}`],
    assenza_bloccata_massimale: ['assenze', `Richiesta oltre il massimo di assenti (versione precedente): ${giorno(d.data)}`],
    richiesta_massimale_autorizzata: ['assenze', `Autorizzata una richiesta oltre il massimo (versione precedente)${nota(d.motivazione)}`],
    richiesta_massimale_rifiutata: ['assenze', 'Rifiutata una richiesta oltre il massimo (versione precedente)'],
    proposta_accettata: ['sostituzioni', `Confermate le proposte del ${d.data ? dataFrase(d.data) : 'giorno'}`],
    proposta_decisa: ['sostituzioni', `Decise le sostituzioni del ${d.data ? dataFrase(d.data) : 'giorno'}${typeof d.decise === 'number' ? `: ${d.decise} ${d.decise === 1 ? 'incarico' : 'incarichi'}` : ''}`],
    proposta_rifiutata: ['sostituzioni', 'Proposte del giorno rifiutate'],
    decisione_annullata: ['sostituzioni', `Annullata la decisione su ${nome(d.operatore_assente_id)} (${giorno(d.data)}${d.fascia ? `, ${fasciaEstesa(d.fascia)}` : ''})${nota(d.motivo)}`],
    cella_modificata: ['griglia', `Griglia, settimana tipo ${d.settimana_tipo}: ${nome(d.operatore_id)}, ${GIORNI[d.giorno]} ${d.fascia ? fasciaEstesa(d.fascia) : ''}: ${cella(d.precedente)} diventa ${cella(d)}`],
    cella_svuotata: ['griglia', `Griglia, settimana tipo ${d.settimana_tipo}: ${nome(d.operatore_id)}, ${GIORNI[d.giorno]} ${d.fascia ? fasciaEstesa(d.fascia) : ''}: svuotata (c'era ${cella(d.precedente)})`],
    importazione_excel: ['griglia', `Importato un file Excel: settimane ${(d.settimane || []).join(', ')}, ${d.celle} celle, ${d.differenze} differenze${d.operatori_creati ? `, aggiunte ${d.operatori_creati} persone` : ''}`],
    rotazione_accettata: ['griglia', `Applicata la rotazione: ${d.cambi} cambi nelle settimane tipo`],
    rotazione_rifiutata: ['griglia', 'Proposta di rotazione rifiutata'],
  }[azione];
  return x ? { cat: x[0], testo: x[1], gravita: x[2] ?? null } : { cat: 'gestione', testo: azione.replace(/_/g, ' '), gravita: null };
}

const SC_PAGINA_REGISTRO = 40;
async function sRegistro(el) {
  const r = (await prova(() => api('GET', '/api/registro'))) || [];
  const voci = r.map((x) => {
    let d = {};
    try { d = JSON.parse(x.dettaglio); } catch { /* dettaglio non leggibile: si mostra grezzo */ }
    const v = { ...x, ...descriviRegistro(x.azione, d && typeof d === 'object' ? d : {}) };
    v.chi = x.nome ? scChi(x.nome, x.livello) : 'Il sistema';
    v.cerca = `${v.testo} ${v.chi}`.toLowerCase();
    return v;
  });
  const chiavi = ['tutti', ...Object.keys(CATEGORIE_REGISTRO)];
  let filtro = chiavi.includes(stato.filtroRegistro) ? stato.filtroRegistro : 'tutti';
  let mostrate = SC_PAGINA_REGISTRO;
  const conta = (k) => voci.filter((v) => k === 'tutti' || v.cat === k).length;
  const lista = h('ul', { class: 'elenco' });
  const piede = h('div', { class: 'sc-piede-registro' });
  const chip = h('div', { class: 'sc-chips', role: 'group', 'aria-label': 'Mostra solo' });
  const scheda = h('div', { class: 'scheda piatta' }, lista);
  const vuoto = h('div', null);

  const dettaglioVoce = (v) => {
    const d = dialogo('Che cosa è successo', h('p', { class: 'sc-testo-finestra' }, v.testo),
      h('dl', { class: 'dettagli' }, h('dt', null, 'Chi'), h('dd', null, v.chi), h('dt', null, 'Quando'), h('dd', null, quandoTs(v.ts)), h('dt', null, 'Tipo'), h('dd', null, CATEGORIE_REGISTRO[v.cat])),
      h('details', { class: 'sc-dettagli' }, h('summary', null, 'Dettaglio tecnico', icona('chevron-giu', { classe: 'sc-chevron' })), h('code', { class: 'sc-codice' }, `${v.azione} ${v.dettaglio}`)),
      h('div', { class: 'riga' }, bottone('Chiudi', { classe: 'primario', azione: () => d.close() })));
  };
  function disegna() {
    const q = $('#cerca')?.value.trim().toLowerCase() ?? '';
    const visibili = voci.filter((v) => (filtro === 'tutti' || v.cat === filtro) && (!q || v.cerca.includes(q)));
    chip.replaceChildren(...chiavi.filter((k) => k === 'tutti' || conta(k)).map((k) => h('button', { type: 'button', class: 'sc-chip', 'aria-pressed': String(k === filtro),
      onclick: () => { filtro = k; stato.filtroRegistro = k; mostrate = SC_PAGINA_REGISTRO; disegna(); } },
    k === 'tutti' ? 'Tutto' : CATEGORIE_REGISTRO[k], h('span', { class: 'sc-chip-n' }, conta(k)))));
    lista.replaceChildren(...visibili.slice(0, mostrate).map((v) => voceElenco({
      inizio: h('span', { class: 'sc-icona-registro' }, icona(ICONE_REGISTRO[v.cat] ?? 'registro')),
      titolo: v.testo, sotto: `${v.chi} · ${scQuando(v.ts)}`,
      fine: v.gravita ? badge(v.gravita, v.gravita === 'no' ? 'Importante' : 'Attenzione', 'allerta') : null, azione: () => dettaglioVoce(v) })));
    scheda.hidden = !visibili.length;
    vuoto.replaceChildren(visibili.length ? '' : statoVuoto({ icona: 'registro', titolo: voci.length ? 'Nessun risultato' : 'Il registro è vuoto', testo: voci.length ? 'Prova con un\'altra categoria o con un\'altra parola.' : 'Quando qualcuno fa qualcosa nel sito la trovi qui.' }));
    piede.replaceChildren(visibili.length > mostrate
      ? h('div', { class: 'riga sc-altre' }, h('span', { class: 'sc-sotto' }, `Ne vedi ${mostrate} su ${visibili.length}.`), bottone(`Mostra altre ${Math.min(SC_PAGINA_REGISTRO, visibili.length - mostrate)}`, { azione: () => { mostrate += SC_PAGINA_REGISTRO; disegna(); } }))
      : visibili.length ? h('p', { class: 'sc-sotto sc-fine-elenco' }, `${visibili.length} ${visibili.length === 1 ? 'voce' : 'voci'} in tutto, dalla più recente.`) : null);
  }
  stato.dopoRicerca = () => { mostrate = SC_PAGINA_REGISTRO; disegna(); };
  aggiungi(el, h('p', { class: 'sc-sotto sc-frase-registro' }, `Le ultime ${voci.length} azioni. Ogni riga è legata alla precedente: se qualcuno la cambiasse, il registro lo segnalerebbe.`), chip, scheda, vuoto, piede);
  disegna();
}
