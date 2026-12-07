# Due coordinatori e avvisi di esito

Questo documento è il contratto tra il server e le pagine: chi può fare cosa, le rotte con esempi di richieste e risposte, i codici di errore.
Le pagine si possono scrivere leggendo solo questo file.

## In breve

- I coordinatori sono due: **Coordinatore assoluto** (uno solo, sopra tutto il sistema, mai nei turni) e **Coordinatore relativo**
  (uno solo attivo per volta; può partecipare ai turni oppure no, a sua scelta).
- Nel database tutti e due hanno `ruolo = 'admin'`: verifica a due passaggi, durata e numero di sessioni, limiti dei tentativi sono gli stessi.
  La differenza la fa `livello` (`'assoluto'` o `'relativo'`).
- Il relativo fa **tutto il lavoro di coordinamento** dell'assoluto, tranne gestire i coordinatori e decidere le **proprie** assenze.
- Il relativo che partecipa ai turni ha una riga nella griglia (un operatore collegato): per sé fa quello che fa un operatore
  (incarichi, richieste di assenza, avvisi, «Ho visto»). Le sue richieste le decide **solo l'assoluto**.
- Quando un coordinatore approva, rifiuta, inserisce a mano o annulla un'assenza, la persona interessata riceve un **avviso di esito**
  nella sua pagina (stesso meccanismo degli avvisi di sostituzione: resta finché preme «Ho visto»).

Testi da usare nelle pagine: «Coordinatore assoluto», «Coordinatore relativo», «il coordinamento». Mai «admin», mai «la coordinatrice»:
dove serve una persona si usa il suo nome (`nome`, `deciso_da_nome`).

## Chi può fare cosa

| Azione | Assoluto | Relativo | Operatore |
| --- | :-: | :-: | :-: |
| Griglia, operatori e inviti da operatore, impostazioni, chiusure, proposte, rotazione, riepilogo, registro | sì | sì | no |
| Importa/esporta Excel, salva configurazione, «Togli tutto», «Ripristina» | sì | sì (*) | no |
| Decidere richieste, inserire e annullare assenze **degli operatori** | sì | sì | no |
| Decidere, inserire o annullare (da coordinatore) le assenze **del relativo** | sì | **no** | no |
| Elenco coordinatori, invitare il relativo, disattivarlo/riattivarlo, ridargli l'accesso, annullare un invito | sì | **no** | no |
| «Partecipo ai turni» del relativo | sì (per lui) | sì (per sé) | no |
| Cambiare il nome da mostrare | di tutti | solo il suo | no |
| Incarichi propri, chiedere assenze, ritirarle/annullarle (da oggi in poi), avvisi e «Ho visto» | **mai** | solo se è nei turni | sì |

(*) Il ripristino da file è rifiutato al relativo se il file gli darebbe assenze approvate che adesso non ha
(sarebbe un modo per approvarsele da solo): in quel caso lo può fare solo l'assoluto (`serve_assoluto` nell'anteprima).

Errore per le azioni riservate all'assoluto: `403 SOLO_COORDINATORE_ASSOLUTO`, con un messaggio in italiano da mostrare così com'è.

## Regole

1. **Un solo assoluto.** Si crea da terminale (`npm run crea-admin`); un secondo viene rifiutato. Non si disattiva, non entra mai nei turni.
2. **Un solo relativo attivo** (costante `MAX_COORDINATORI_RELATIVI = 1` in `src/domain/costanti.js`). Invitarne un altro mentre ce n'è
   uno attivo dà `409 LIMITE_COORDINATORI` con il nome di chi c'è già. Un nuovo invito prende il posto di quello non ancora usato.
3. **Un coordinatore non si cancella**: si disattiva. Da disattivato non entra (risposta identica a una password sbagliata), le sue sessioni
   si chiudono subito, se era nei turni ne esce, lo storico resta. Riattivato entra di nuovo ma resta fuori dai turni finché non li riaccende.
4. **«Partecipo ai turni»**: acceso crea la riga nei turni (nome del coordinatore, in fondo all'elenco, in rotazione) oppure riattiva quella di
   prima; spento la disattiva come un operatore qualsiasi (sostituzioni future da rifare, richieste in attesa chiuse, storico intatto,
   collegamento conservato). Disattivare quella riga dalla pagina Operatori è la stessa cosa: il relativo continua a entrare da coordinatore.
5. **Il relativo non si approva da solo**: né decidendo la propria richiesta, né inserendosi un'assenza «a mano», né con il gruppo di
   un'altra richiesta, né annullando da coordinatore le proprie assenze passate, né con un file di ripristino fatto apposta.
6. **Avvisi di esito**: uno per richiesta (i giorni chiesti insieme stanno nello stesso avviso), scritto nella stessa transazione della
   decisione, mai doppio (chiave unica nel database). Chi ritira o annulla da sé la propria richiesta non riceve avvisi (lo sa già);
   il coordinamento riceve, come prima, l'avviso in `GET /api/avvisi`.
7. **Due coordinatori sulla stessa richiesta**: vince il primo; il secondo riceve `409 GIA_DECISA` con chi, come e quando. Nessun doppio effetto.
8. Il registro dice sempre **chi** (nome e livello) ha deciso, inserito o annullato.
9. Gli avvisi del coordinamento (`/api/avvisi`) sono condivisi tra i due coordinatori (quando uno preme «Ho visto» sparisce per tutti e due),
   tranne quelli che riguardano il relativo stesso: li vede e li chiude solo l'assoluto.

## Contratto API

Tutte le rotte rispondono JSON. Le scritture vogliono `Content-Type: application/json` e l'intestazione `X-CSRF` (il valore di `csrf`).
I coordinatori devono aver completato la verifica a due passaggi, altrimenti `403 MFA_RICHIESTA`.

### `GET /api/io` (anche prima della verifica a due passaggi)

```json
{
  "ruolo": "admin", "login": "rbassi", "mfa_ok": true, "mfa_attiva": true, "modalita_prova": false, "csrf": "…",
  "utente_id": 2, "livello": "relativo", "nome": "Rita Bassi", "operatore_id": 16,
  "in_calendario": true, "puo_gestire_coordinatori": false, "registro_ok": true
}
```

| Campo | Assoluto | Relativo | Operatore |
| --- | --- | --- | --- |
| `livello` | `"assoluto"` | `"relativo"` | `null` |
| `nome` | nome del coordinatore (o il login se non c'è) | idem | nome nella griglia |
| `operatore_id` | `null` | la sua riga nei turni (anche se spenta), oppure `null` | la sua riga |
| `in_calendario` | `false` | `true` se la riga c'è ed è attiva | `true` |
| `puo_gestire_coordinatori` | `true` | `false` | `false` |

Uso tipico: menu «Coordinatori» se `puo_gestire_coordinatori`; sezione «I miei turni» se `ruolo === 'admin' && in_calendario`.

### Registrazione: `POST /api/registrazione` (pubblica)

Stesso flusso per operatori e coordinatore relativo: il codice dice chi è.

```json
// richiesta
{ "invito": "ABCD-EFGH-JKLM-NPQR", "password": "GlicineBlu-Nord2749" }
// risposta
{ "ok": true, "login": "rbassi", "coordinatore": true }
```

Per il relativo dopo la registrazione si entra con `login` e al primo accesso si configura la verifica a due passaggi (`mfa: "da_configurare"`
nella risposta di `/api/accesso`). Errori: `400 INVITO_NON_VALIDO` (sbagliato, usato, scaduto o sostituito), `400 PASSWORD_DEBOLE`,
`409 LIMITE_COORDINATORI` (nel frattempo è tornato attivo un altro relativo), `409 LOGIN_USATO`, `409 OPERATORE_GIA_COLLEGATO`.

### Coordinatori (solo assoluto, tranne dove indicato)

#### `GET /api/coordinatori`

```json
{
  "coordinatori": [
    { "id": 1, "login": "coordinatrice", "nome": "Carla Neri", "livello": "assoluto", "attivo": true, "operatore_id": null, "operatore_nome": null,
      "in_calendario": false, "verifica_attiva": true, "creato_il": 1764000000000, "invito_scade": null, "io": true },
    { "id": 2, "login": "rbassi", "nome": "Rita Bassi", "livello": "relativo", "attivo": true, "operatore_id": 16, "operatore_nome": "Rita Bassi",
      "in_calendario": true, "verifica_attiva": false, "creato_il": 1764100000000, "invito_scade": 1764700000000, "io": false }
  ],
  "inviti": [ { "id": 3, "nome": "Gino Verdi", "login": "gverdi", "calendario": "fuori", "operatore_id": null, "operatore_nome": null, "scade_il": 1764800000000 } ],
  "massimo_relativi": 1
}
```

`invito_scade` = c'è un codice per ridare l'accesso non ancora usato (scade a quell'ora). `inviti` = inviti per un **nuovo** relativo non ancora usati.
L'elenco è in ordine: assoluto, relativi attivi, relativi disattivati.

#### `POST /api/coordinatori/inviti`: invitare il relativo

```json
// richiesta: calendario = "fuori" (predefinito) | "nuovo" (entra nei turni quando si registra) | "esistente" (è già nella griglia)
{ "nome": "Rita Bassi", "login": "rbassi", "calendario": "esistente", "operatore_id": 7 }
// risposta: il codice si mostra UNA volta sola (nel database c'è solo l'hash); vale 7 giorni
{ "codice": "ABCD-EFGH-JKLM-NPQR", "login": "rbassi", "scade_il": 1764700000000 }
```

- `nome`: da 2 a 80 caratteri. `login` facoltativo (3-40 caratteri: lettere, cifre, `.`, `_`, `-`): se manca lo propongo io dal nome
  («Anna Maria Rossi» → `arossi`, poi `arossi2`…). Va comunicato alla persona insieme al codice.
- `esistente`: la persona dei turni non deve avere già un accesso (da operatore o da coordinatore). Gli inviti da operatore non usati per lei si annullano.
- Errori: `400 DATI_NON_VALIDI`, `400 LOGIN_NON_VALIDO`, `409 LOGIN_USATO`, `404 OPERATORE_INESISTENTE`, `409 OPERATORE_GIA_COLLEGATO`,
  `409 LIMITE_COORDINATORI` (`{ "massimo": 1, "attivi": ["Rita Bassi"] }`).

#### `DELETE /api/coordinatori/inviti/:id`: annullare un invito non usato

Risposta `{ "ok": true }`; `404 NON_TROVATO` se è già usato o scaduto.

#### `POST /api/coordinatori/:id/attivo`: disattivare o riattivare il relativo

```json
{ "attivo": false }
// risposta
{ "ok": true, "attivo": false, "in_calendario": false, "uscito_dai_turni": true, "decisioni_tolte": [ { "data": "2026-12-03", "fascia": "M", "tipo": "RECEPTION", "etichetta": "RECEPTION 1", "assente": "Op 1", "sostituto": "Rita Bassi" } ] }
```

`decisioni_tolte` = sostituzioni future che doveva fare e che tornano da decidere (stesso formato della disattivazione di un operatore).
Errori: `409 COORDINATORE_ASSOLUTO` (l'assoluto non si disattiva), `409 LIMITE_COORDINATORI` (riattivare con un altro relativo già attivo), `404 NON_TROVATO`.

#### `POST /api/coordinatori/:id/accesso`: ridare l'accesso al relativo

Corpo vuoto `{}`. Risposta `{ "codice": "…", "login": "rbassi", "scade_il": … }`. Quando la persona lo usa in `/api/registrazione`
sceglie una nuova password **e rifà la verifica a due passaggi** (telefono perso); le sue sessioni si chiudono. Vale solo l'ultimo codice.
Errori: `409 COORDINATORE_DISATTIVATO` (prima riattivarlo), `409 COORDINATORE_ASSOLUTO`.
L'assoluto che perde password o telefono si ripristina da terminale: `ADMIN_LOGIN=… ADMIN_PASSWORD=… AZZERA_VERIFICA=1 npm run reimposta-password`.

#### «Partecipo ai turni»: `POST /api/coordinatori/:id/calendario` (assoluto) e `POST /api/io/calendario` (il relativo per sé)

```json
{ "partecipa": true }
// risposta
{ "ok": true, "in_calendario": true, "operatore_id": 16, "operatore_creato": false, "decisioni_tolte": [] }
// spegnendo
{ "ok": true, "in_calendario": false, "operatore_id": 16, "operatore_creato": false, "decisioni_tolte": [ … ], "incarichi_in_griglia": 4 }
```

`incarichi_in_griglia` = quante celle della griglia ha ancora (restano scritte ma non valgono finché è fuori: conviene dirlo).
Errori: `409 ASSOLUTO_FUORI_DAI_TURNI`, `409 COORDINATORE_DISATTIVATO`, `403 SOLO_COORDINATORE_ASSOLUTO` (relativo su un altro coordinatore), `400 DATI_NON_VALIDI`.

#### `PUT /api/coordinatori/:id`: nome da mostrare (assoluto per tutti, relativo solo per sé)

```json
{ "nome": "Rita Bassi" }   →   { "ok": true, "nome": "Rita Bassi" }
```

#### `POST /api/operatori/:id/promuovi`: un operatore con il suo accesso diventa relativo (solo l'assoluto)

Tiene nome utente e password e resta nei turni; le sue sessioni si chiudono e alla prossima entrata attiva la verifica a due passaggi.
Errori: `SENZA_ACCESSO` (non si è ancora registrato: si invita da «Coordinatori»), `GIA_COORDINATORE`, `OPERATORE_DISATTIVATO`, `LIMITE_COORDINATORI`.

```json
{}   →   { "ok": true, "login": "op3" }
```

### Assenze e richieste

#### `POST /api/assenze`

- **Operatore, oppure relativo nei turni per sé** (nessun `operatore_id` nel corpo): richiesta in attesa, come prima.
  ```json
  { "data": "2026-12-07", "tipo": "GIORNO", "motivo": "Ferie", "gruppo": 120 }   →   { "esito": "in_attesa", "id": 121, "oltre_massimale": false }
  ```
  Per il relativo fuori dai turni: `403 FUORI_DAL_CALENDARIO`. L'assoluto senza `operatore_id`: `400 DATI_NON_VALIDI` («Scegli l'operatore»).
- **Coordinatore con `operatore_id`**: assenza già approvata, come prima, con in più `gruppo`.
  ```json
  { "operatore_id": 3, "data": "2026-12-07", "tipo": "GIORNO", "motivo": "Ferie", "gruppo": 130 }
  →  { "id": 131, "gruppo": 130, "oltre_massimale": false, "decisioni_tolte": [] }
  ```
  **Nuovo:** per inserire più giorni con **un solo avviso** all'operatore, nelle chiamate dopo la prima passate come `gruppo`
  l'`id` restituito dalla prima chiamata riuscita (un gruppo che non è di quell'operatore viene ignorato).
  Il relativo che indica la propria riga: `403 SOLO_COORDINATORE_ASSOLUTO`.

#### `DELETE /api/assenze/:id`

Come prima. Il relativo sulla propria assenza agisce come un operatore (solo da oggi in poi, `400 DATA_PASSATA` per quelle passate;
l'assoluto riceve l'avviso). Su quelle di un altro relativo: `403 SOLO_COORDINATORE_ASSOLUTO`. Quando annulla un coordinatore,
l'operatore riceve l'avviso `assenza_annullata`. Il testo salvato come risposta è ora «annullata dal coordinamento».

#### `GET /api/assenze?da=…&a=…[&mie=1]`

- Coordinatore (senza `mie`): tutte le assenze valide nel periodo; ogni voce ha in più
  `deciso_da_nome`, `deciso_da_livello`, `deciso_il`, `del_coordinatore_relativo`.
- Operatore, oppure relativo nei turni con `mie=1`: solo le proprie (come prima), con in più `deciso_da_nome`, `deciso_da_livello`, `deciso_il`.

```json
{ "id": 121, "data": "2026-12-07", "tipo": "GIORNO", "stato": "approvata", "oltre_massimale": 0, "motivo": "Ferie", "gruppo": 120,
  "origine": "operatore", "creato_il": 1764100000000, "nome": "Op 1", "operatore_id": 3, "deciso_il": 1764110000000,
  "deciso_da_nome": "Rita Bassi", "deciso_da_livello": "relativo", "motivazione": null, "del_coordinatore_relativo": false }
```

#### `GET /api/richieste`: da decidere (come prima, con due campi in più)

```json
{ "id": 140, "operatore_id": 16, "nome": "Rita Bassi", "data": "2026-12-11", "tipo": "GIORNO", "motivo": "Ferie", "gruppo": 140,
  "oltre_massimale": 0, "creato_il": …, "fasce": [ … ], "incarichi": [ … ],
  "del_coordinatore_relativo": true, "puoi_decidere": false }
```

`del_coordinatore_relativo` = è una richiesta del relativo. `puoi_decidere` = chi guarda la può decidere (falso solo per il relativo sulle
proprie). Suggerimento: per il relativo mostrarle a parte («la decide il coordinatore assoluto») e non contarle nel numero da decidere;
per l'assoluto evidenziarle.

#### `GET /api/richieste?decise=1[&giorni=30]`: già decise (ultimi N giorni, al massimo 500, la più recente per prima)

```json
{ "id": 121, "operatore_id": 3, "nome": "Op 1", "data": "2026-12-07", "tipo": "GIORNO", "stato": "approvata", "esito": "approvata",
  "motivo": "Ferie", "gruppo": 120, "motivazione": null, "deciso_il": 1764110000000,
  "deciso_da_nome": "Rita Bassi", "deciso_da_livello": "relativo", "del_coordinatore_relativo": false }
```

`esito`: `approvata` | `rifiutata` | `annullata` (annullata da un coordinatore dopo). Le richieste ritirate da chi le aveva fatte non ci sono.

#### `POST /api/richieste/:id`: decidere

Corpo e risposta come prima. Errori nuovi:

```json
// 409: un altro coordinatore l'ha già decisa
{ "errore": "GIA_DECISA", "messaggio": "Questa richiesta è già stata approvata da Rita Bassi (coordinatore relativo) oggi alle 10:32. Ricarica la pagina.",
  "stato": "approvata", "deciso_da_nome": "Rita Bassi", "deciso_da_livello": "relativo", "deciso_il": 1764110000000 }
// 409: chi l'aveva fatta l'ha ritirata
{ "errore": "RICHIESTA_RITIRATA", "messaggio": "Questa richiesta è stata ritirata da chi l'aveva fatta: …", "stato": "ritirata" }
```

Prima una richiesta già decisa dava `404 NON_TROVATA`; ora `404` resta solo per un id che non esiste. Su una richiesta del relativo,
il relativo riceve `403 SOLO_COORDINATORE_ASSOLUTO`. Dopo un 409 conviene ricaricare l'elenco.

### Avvisi alla persona: `GET /api/notifiche` e `POST /api/notifiche/lette`

Valgono per l'operatore e per il relativo nei turni (fuori dai turni: `403 FUORI_DAL_CALENDARIO`; l'assoluto: `403 NON_AUTORIZZATO`).
Oltre a `sostituzione_assegnata` e `sostituzione_tolta` (invariati) arrivano quattro tipi nuovi:

| `tipo` | `dettaglio.esito` | Quando |
| --- | --- | --- |
| `richiesta_approvata` | `approvata` | un coordinatore ha approvato la sua richiesta |
| `richiesta_rifiutata` | `rifiutata` | un coordinatore l'ha rifiutata (con `nota`, se scritta) |
| `assenza_inserita` | `inserita` | un coordinatore gli ha inserito un'assenza |
| `assenza_annullata` | `annullata` | un coordinatore gli ha annullato un'assenza o una richiesta (`stato_prima`: `approvata` o `in_attesa_admin`) |

```json
{ "id": 57, "ts": 1764110000000, "tipo": "richiesta_approvata",
  "dettaglio": {
    "esito": "approvata", "data": "2026-12-07", "a": "2026-12-09",
    "giorni": [ { "id": 120, "data": "2026-12-07", "tipo": "GIORNO" }, { "id": 121, "data": "2026-12-08", "tipo": "GIORNO" }, { "id": 122, "data": "2026-12-09", "tipo": "M" } ],
    "motivo": "Ferie", "nota": null, "deciso_da_nome": "Rita Bassi", "deciso_da_livello": "relativo"
  } }
```

- `data`/`a` = primo e ultimo giorno; `giorni[].tipo` = `GIORNO` | `M` | `P` (giorno intero, mattina, pomeriggio).
- `motivo` = il motivo scritto da chi ha chiesto (per le inserite, quello scritto dal coordinatore). `nota` = solo per i rifiuti: la risposta
  del coordinatore. La motivazione per superare il massimale resta al coordinamento e non arriva mai all'operatore.
- `deciso_da_nome` e `deciso_da_livello` = chi ha deciso. Testo suggerito: «Approvata da Rita Bassi (Coordinatore relativo)».
- Gli esiti restano finché non si preme «Ho visto», anche se il giorno è passato. Le sostituzioni, come prima, solo da oggi in poi.
- Ordine: per `dettaglio.data`, poi fascia, poi id. Un «Ho visto» può mandare insieme gli id di tutti i tipi.
- **Attenzione per `public/operatore.js`:** oggi la pagina disegna solo i due tipi di sostituzione; con gli esiti il riquadro
  «Novità sui tuoi incarichi» resta vuoto (titolo e «Ho visto» senza contenuto) e il messaggio che compare dice «Un incarico in più è stato tolto».

### Altre rotte cambiate

- `GET /api/operatori`: ogni operatore ha `coordinatore` = `"relativo"` se è la riga nei turni del relativo, altrimenti `null`.
  Per quella riga niente «Invita» né «Nuovo codice»: `POST /api/inviti` risponde `409 COORDINATORE_COLLEGATO`
  (l'accesso del relativo si gestisce da «Coordinatori»). Riattivarla mentre il coordinatore è disattivato: `409 COORDINATORE_DISATTIVATO`.
  `POST /api/operatori` e `PUT /api/operatori/:id` rifiutano come codice il nome utente di un account esistente (`409 CODICE_USATO`).
- `POST /api/inviti` per una persona per cui c'è un invito da relativo in corso: `409 INVITO_COORDINATORE_IN_CORSO`.
- `GET /api/avvisi` (coordinamento): al relativo non arrivano quelli che riguardano lui; `POST /api/avvisi/letti` li ignora.
- `GET /api/registro`: ogni riga ha in più `nome` (nome del coordinatore o dell'operatore) e `livello` (`assoluto`, `relativo` o `null`).
  Le righe di decisione hanno nel `dettaglio` anche `chi: { nome, livello }`, che non cambia se poi qualcuno cambia nome.
  Azioni nuove: `invito_coordinatore`, `invito_coordinatore_annullato`, `invito_reimpostazione_coordinatore`, `coordinatore_registrato`,
  `coordinatore_disattivato`, `coordinatore_riattivato`, `coordinatore_nei_turni`, `coordinatore_fuori_dai_turni`, `coordinatore_rinominato`.
- `POST /api/configurazione/anteprima`: in più `coordinatori_nei_turni: [{ nome, resta }]` (`resta: false` = il file usa il suo numero per
  un'altra persona e lui esce dai turni) e `serve_assoluto` (vero se per il relativo il ripristino sarebbe rifiutato).
  `operatori_che_spariscono` non contiene più la riga del relativo, che non sparisce mai.
- `POST /api/configurazione/ripristina`: in più `coordinatori_usciti_dai_turni: ["…"]`. Chi aveva deciso un'assenza che c'era già resta lo stesso.
- `POST /api/configurazione/svuota`: la riga nei turni del relativo resta (vuota); `tolto.operatori` non la conta.

## Codici di errore

Ogni errore è `{ "errore": "CODICE", "messaggio": "frase in italiano da mostrare così com'è", …campi in più }`. I campi in più stanno
allo stesso livello di `errore` (per esempio `deciso_da_nome`), non dentro un oggetto `extra`.

| HTTP | `errore` | Quando | Campi in più |
| --- | --- | --- | --- |
| 403 | `SOLO_COORDINATORE_ASSOLUTO` | azione riservata all'assoluto, o il relativo sulle proprie assenze | - |
| 403 | `FUORI_DAL_CALENDARIO` | il relativo fuori dai turni usa una funzione da operatore | - |
| 403 | `NON_AUTORIZZATO` | ruolo sbagliato (operatore su funzioni del coordinamento, assoluto su funzioni da operatore) | - |
| 409 | `GIA_DECISA` | la richiesta è già stata decisa (o annullata) | `stato`, `deciso_da_nome`, `deciso_da_livello`, `deciso_il` |
| 409 | `RICHIESTA_RITIRATA` | chi l'aveva fatta l'ha ritirata | `stato: "ritirata"` |
| 409 | `LIMITE_COORDINATORI` | c'è già un relativo attivo | `massimo`, `attivi` (nomi) |
| 409 | `LOGIN_USATO` | nome utente già usato da un account, da un operatore o da un altro invito | - |
| 400 | `LOGIN_NON_VALIDO` | nome utente scritto male | - |
| 409 | `OPERATORE_GIA_COLLEGATO` | la persona dei turni scelta ha già un accesso | - |
| 409 | `COORDINATORE_COLLEGATO` | invito da operatore per la riga del relativo | - |
| 409 | `INVITO_COORDINATORE_IN_CORSO` | invito da operatore per chi ha un invito da relativo non usato | - |
| 409 | `COORDINATORE_ASSOLUTO` | disattivare o ridare l'accesso all'assoluto dall'app | - |
| 409 | `COORDINATORE_DISATTIVATO` | turni, accesso o riattivazione della riga di un coordinatore disattivato | - |
| 409 | `ASSOLUTO_FUORI_DAI_TURNI` | «Partecipo ai turni» per l'assoluto | - |
| 404 | `NON_TROVATO` | coordinatore o invito inesistente | - |
| 409 | `ASSOLUTO_ESISTENTE` | solo da terminale: `crea-admin` con un assoluto che c'è già | - |

## Migrazione del database

Avviene da sola all'apertura (`src/db.js`, funzioni `aggiornaUtenti` e `aggiornaNotifiche`), si può ripetere senza effetti:

- `utenti` riceve `livello`, `nome`, `attivo` (senza ricostruire la tabella). Gli admin di prima: il primo (id più basso) diventa
  **assoluto**, gli eventuali altri relativi. Un indice unico permette un solo assoluto; due trigger impediscono un coordinatore senza
  livello, un operatore con un livello e un assoluto nei turni.
- `notifiche` aveva un CHECK sui tipi che non si può cambiare: la tabella si **ricostruisce** in una transazione (copia di tutte le righe,
  controllo che siano tante quante prima, indici ricreati, vincoli spenti solo durante la copia) con i tipi nuovi e le colonne `chiave`
  (unica: niente avvisi doppi) e `gruppo`.
- Gli inviti per il relativo stanno in una tabella nuova, `inviti_coordinatori`, così `inviti.operatore_id` resta com'è (NOT NULL) e
  non serve ricostruirla.
- Prova fatta il 26/11/2026 su una **copia** del database vero: 17 tabelle con gli stessi conteggi prima e dopo, `coordinatrice` assoluto,
  controllo di integrità, vincoli e registro a catena a posto, accesso con verifica a due passaggi e pagine dei coordinatori funzionanti.

## Strumenti per le prove

`node <squadra>/strumenti/prepara-db.cjs <radice V2> <cartella> --relativo=calendario --assenze` crea un database inventato con
l'assoluto (`coordinatrice`, «Carla Neri»), il relativo (`relativo`, «Sara Ricci», nei turni) e richieste in tutti gli stati
(con gli avvisi di esito già pronti). `--relativo=fuori` lo mette fuori dai turni («Rita Bassi»), `--relativo=nessuno` (predefinito) non lo crea.
Password in `credenziali.json`; codice della verifica a due passaggi `000000` (solo con `INSECURE_LOCAL=1`).
