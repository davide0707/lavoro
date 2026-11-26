# Sistema grafico di Turni ufficio

Come sono fatte le schermate: colori, misure, componenti, icone e regole. Chi scrive una schermata usa questi pezzi **così come sono**;
se manca qualcosa di comune si chiede di aggiungerlo qui, non si inventa una variante.

## File e ordine (la cascata conta)
| File | Contenuto | Di chi |
|---|---|---|
| `stile.css` | variabili (colori, misure), base, componenti, guscio (barra laterale, intestazione, barra in basso), accesso, regole «da migrare» | sistema grafico |
| `operatore.css` | schermata dell'operatore | Operatore |
| `griglia.css` | griglia delle settimane tipo (anche la vista a giorno del telefono) | Griglia |
| `schermate.css` | richieste, proposte, rotazione, riepilogo, registro | Schermate |
| `gestione.css` | persone (operatori e coordinatori), impostazioni | Persone |

Si caricano in quest'ordine da `index.html`. Nel proprio file si usano solo le **variabili** di `stile.css`, mai colori scritti a mano
(eccezione: il bianco del testo sui pulsanti pieni). Classi nuove nel proprio file: con il prefisso dell'area (`op-`, `gr-`, `sc-`, `pe-`).

## Identità
- Sfondo grigio chiarissimo, **schede bianche** con bordo sottile e ombra leggerissima; un solo colore d'accento (blu).
- Angoli: schede 14 px (`--raggio-scheda`), controlli 10 px (`--raggio`), piccoli 6 px (`--raggio-piccolo`).
- Testo di sistema (Segoe UI / system-ui). Scala fissa: `--f-mini` 12, `--f-piccolo` 13, `--f-testo` 15, `--f-grande` 17, `--f-titolo` 22
  (sul telefono 12/14/16/18/22; con «A+» crescono tutte da sole). **Mai** `font-size` in px fuori da queste variabili, mai sotto 12 px.
- Spazi: `--s-1` 4 · `--s-2` 8 · `--s-3` 12 · `--s-4` 16 · `--s-5` 24 · `--s-6` 32. Altezza controlli `--h-controllo` (38, telefono 44), `--h-tocco` 44.
- Tema scuro curato (bordi al posto delle ombre). Funziona da solo se si usano le variabili.

### Colori (variabili)
`--sfondo` · `--superficie` (schede) · `--superficie-2` (righe, barre) · `--superficie-3` (pieno discreto) · `--bordo` · `--bordo-forte` · `--bordo-campo` (campi, 3:1) ·
`--testo` · `--testo-2` (secondario, 4,5:1) · `--accento` (pieni con testo bianco) · `--accento-testo` (link e testo blu) · `--accento-sf` (sfondo blu tenue) ·
`--ok` / `--ok-sf` · `--attenzione` / `--attenzione-sf` · `--errore` (testo) / `--errore-pieno` (pulsanti) / `--errore-sf`.
**Incarichi** (significato fisso, sempre insieme alla sigla): `--c-verde` numero verde, `--c-rosso` linea rossa, `--c-reception`, `--c-sportello`
(per il testo `--c-sportello-testo`), `--c-altro`. I nomi vecchi (`--pannello`, `--blu`, `--muto`, `--barra`…) funzionano ancora ma non vanno usati nel codice nuovo.

## Icone: `icona(nome, { dimensione, classe, etichetta })`
SVG a tratto su griglia 24×24, colore del testo, `aria-hidden` (con `etichetta` diventa un'immagine con nome). Si mettono dentro i pulsanti prima della parola.
Nomi: `calendario` `calendario-piu` `calendario-x` `griglia` `tabella` `persone` `utente` `utente-piu` `campanello` `posta` `busta` `lampadina` `rotazione`
`aggiorna` `documento` `impostazioni` `registro` `orologio` `freccia-sinistra|destra|su|giu` `chevron-sinistra|destra|su|giu` `piu` `meno` `chiudi` `spunta`
`ok-cerchio` `errore-cerchio` `allerta` `info` `aiuto` `modifica` `cestino` `scarica` `carica` `stampa` `cerca` `menu` `altro` (tre puntini) `esci` `sole` `luna`
`tema-auto` `testo-grande` `filtro` `copia` `annulla` `scambio` `occhio` `occhio-chiuso` `casa` `lucchetto` `chiave` `invia` `immagine` `link`.
Un nome sbagliato mostra «info»: il test `cliente.test.js` lo scopre.

## Componenti (funzioni in `base.js`, classi in `stile.css`)
| Cosa | Come |
|---|---|
| Pagina | il guscio disegna la testata (titolo, una frase). La schermata aggiunge l'azione principale con `azioniPagina({ testo, icona, azione, primario: true })` mentre si disegna: sul computer va nella testata, sul telefono in alto a destra come icona (dalla terza in poi nel menu «tre puntini») |
| Scheda | `div.scheda` (+ `.compatta`, `.piatta` senza margine interno, per elenchi e tabelle); `div.scheda-testa` con `h2` e azioni |
| Sezione | `section.sezione` > `div.sezione-testa` > `h2.sezione-titolo` + `p.sezione-frase` |
| Elenco toccabile | `ul.elenco` di `voceElenco({ inizio, titolo, sotto, fine, azione })`: inizio = `avatar(nome)` o `icona()`, fine = `badge()`; con `azione` tutta la riga si tocca e c'è la freccia |
| Pulsanti | `button` (secondario), `.primario`, `.pericolo`, `.discreto`, `.link`, `.solo-icona` (sempre con `aria-label`); misure `.piccolo` `.grande` `.largo`. Scorciatoia: `bottone(testo, { icona, classe, azione, soloIcona })` |
| Campi | `campo(etichetta, input, { aiuto, errore, pulsante })` → etichetta sopra, aiuto e errore sotto; `c.errore('cosa fare')` / `c.errore('')`. Più campi in colonne: `div.campi` |
| Interruttore | `interruttore('Partecipa ai turni', { acceso, aiuto, cambia: (si) => … })` |
| Segmenti | `segmentato([['M','Mattina'],['P','Pomeriggio']], valore, cambia, { etichetta, largo })` (2–4 scelte sempre visibili) |
| Linguette | `linguette([{ chiave, testo, conta }], attiva, cambia, etichetta)` (viste della stessa pagina; frecce da tastiera) |
| Stato | `badge('ok'│'attesa'│'no'│'info'│'neutro'│'oggi', 'approvata', 'spunta')`: icona + parola, mai solo colore. Numeretto: `span.conta` |
| Incarico | `span.incarico.VERDE` (o `VERDE-ROSSO`, `RECEPTION`, `SPORTELLO`, `ALTRO`) con `span.sigla` + nome + ore |
| Avviso in riga | `avviso('info'│'ok'│'attenzione'│'errore', titolo, frase, ...pulsanti)`; `.compatto` per una riga sola |
| Stato vuoto | `statoVuoto({ icona, titolo, testo, azioni: [bottone(...)] })` |
| Caricamento | `scheletro(righe)` (il guscio lo mostra già cambiando sezione) |
| Finestra | `dialogo(titolo, ...contenuto)` (ultima `div.riga` = pulsanti); `conferma(testo, { titolo, ok, annulla, pericolo })` → true/false; `chiedi(testo)`. Centrata sul computer, **foglio dal basso** sul telefono con maniglia e tasto chiudi (lo aggiunge `mostraModale`). Una sola alla volta |
| Menu «Altro» | `menuAzioni(titolo, [{ testo, icona, azione, pericolo, conta, attiva, file: { accept, onchange } }, null /* separatore */, nodo], { sotto })` |
| Messaggio breve | `messaggio(testo)`, errore: `messaggio(testo, true)` (dire **cosa fare**) |
| Avviso che non blocca | `avvisoFlottante({ titolo, testo, bottoni: [{ testo, primario, azione }] })` |
| Pannello laterale | `apriCassetto(titolo, ...contenuto)` / `chiudiCassetto()` (sul telefono a tutto schermo) |
| Barra azioni in fondo | `div.barra-azioni` con i pulsanti (sul telefono resta attaccata sopra il menu in basso) |
| Tabella | `tabella(intestazioni, righe, vuoto, { schede: true })`: sul computer tabella ordinabile, sul telefono ogni riga diventa una scheda. Intestazione `{ t, num, nosort, telefono: 'titolo'│'nascondi' }`. Mettila in `div.scheda.piatta` |
| Avatar | `avatar(nome)` (in `richieste.js`), `span.avatar.piccolo` per 28 px |

### Esempio
```js
async function sEsempio(el) {
  azioniPagina({ testo: 'Nuova persona', icona: 'utente-piu', primario: true, azione: nuovaPersona });
  const persone = (await prova(() => api('GET', '/api/operatori'))) || [];
  if (!persone.length) return aggiungi(el, statoVuoto({ icona: 'persone', titolo: 'Non c\'è ancora nessuno',
    testo: 'Aggiungi la prima persona: bastano nome e cognome.', azioni: [bottone('Nuova persona', { icona: 'piu', classe: 'primario', azione: nuovaPersona })] }));
  aggiungi(el, h('section', { class: 'sezione' },
    h('div', { class: 'sezione-testa' }, h('h2', { class: 'sezione-titolo' }, 'Persone')),
    h('ul', { class: 'elenco' }, persone.map((p) => voceElenco({ inizio: avatar(p.nome), titolo: p.nome, sotto: p.codice,
      fine: p.registrato ? badge('ok', 'Accesso attivo', 'spunta') : badge('attesa', 'Da invitare', 'orologio'), azione: () => apriPersona(p) })))));
}
```

## Guscio (in `guscio.js` e `accesso.js`)
- **Computer (≥ 1024 px)**: barra laterale con gruppi «Ogni giorno» (Richieste, Proposte, I miei turni se il coordinatore è nei turni), «Pianificazione»
  (Griglia, Rotazione, Riepilogo), «Gestione» (Persone, Impostazioni, Registro); in alto ricerca, A+, tema, nome, Esci. Scorciatoie `/`, `Esc`, `Alt+1…8`, `Ctrl+Z` (non scritte a schermo).
- **Tablet (720–1023 px)**: la barra laterale si apre col tasto menu.
- **Telefono (< 720 px)**: in alto il titolo corto e le azioni della pagina; in basso Richieste · Proposte · Griglia · Persone · Altro (numeretti);
  «Altro» è un foglio con le altre sezioni, testo grande, tema, esci. L'operatore ha in basso Turni · Assenze · Avvisi e in alto il tasto profilo.
- Scorre **la pagina intera** (non un riquadro): l'intestazione è fissa in alto (`--testa-fissa`), il menu del telefono fisso in basso (`--h-nav`).
  Ciò che deve restare attaccato in fondo usa `position: sticky; bottom: calc(var(--h-nav) + env(safe-area-inset-bottom))` (lo fa già `.barra-azioni`).
- Funzioni utili: `apri(sezione)`, `testataPagina({ titolo, breve, frase, azioni })` (per chi disegna da sé tutta la pagina: sul telefono la testata si nasconde e titolo e azioni vanno in alto), `disegnaNavBasso(voci, attiva)`,
  `disegnaNavOperatore()`. L'operatore può definire `cambiaSchedaOperatore(chiave)` ('turni'│'assenze'│'avvisi') e `sMieiTurni(el)` (vista del relativo nei turni): il guscio li usa se ci sono.
- `stato.io`: `ruolo`, `livello` ('assoluto'│'relativo'), `nome`, `in_calendario`, `puo_gestire_coordinatori` (vedi `RUOLI.md`). `descriviLivello()` dà «Coordinatore assoluto/relativo».

## Regole
**Fai**
- Una schermata, un compito: titolo + una frase + **una** azione principale; il resto in «Altro» (`menuAzioni`) o in sezioni che si aprono (`details`).
- Sul telefono elenchi a schede, mai tabelle larghe; bersagli ≥ 44 px; campi a 16 px (lo fanno le variabili); margini 16 px; niente hover come unica indicazione.
- Stato sempre con icona + parola; date leggibili («giovedì 26 novembre»); errori che dicono cosa fare; pulsante disabilitato durante la richiesta (niente doppio clic).
- Prova chiaro, scuro, «A+», 360–1440 px; `controllaLayout()` senza simboli, senza scorrimento orizzontale.

**Non fare**
- Niente emoji né simboli usati come icone (✉ ⇄ ☺ ▦ ☰ ◀ ▶ ✓ ✕ ⚠ ★ ↶ ↻ → ← ↕ ×): usa `icona()` o una parola.
- Niente `style="…"`, `<style>`, `innerHTML` con dati, librerie o font esterni (regole di sicurezza della pagina).
- Niente colori o misure scritti a mano, niente varianti personali dei componenti, niente testo sotto 12 px, niente gergo («admin», «MFA», «token»).
- Niente finestre una sopra l'altra né popup che bloccano per un avviso: l'avviso va dentro la pagina.

## Da togliere più avanti
- `adattaAlTelefono()` (`guscio.js`) e le regole `table.dati.carte`, `.allerta`, `.guida`, `.barra-strumenti`, `.esito`, `.lista-passi`, `.filtri`, `.form-assenza`… nella parte
  «da migrare» di `stile.css`: si tolgono quando **tutte** le schermate usano `tabella(…, { schede: true })` e i componenti sopra (ogni agente lo segnala nel rapporto).
- Le tre righe «barre in fondo delle schermate vecchie» (`body .barra-conferma`, `.barra-salva`, `.barra-selezione`, `.comandi-mobile`) quando quelle barre diventano `.barra-azioni`.
