# Sicurezza e GDPR

Nessun sistema è sicuro al 100%: qui è scritto cosa fa il programma, cosa va fatto sul server quando si va online e quali sono i limiti.

## Protezioni attive nel codice

### Accessi e password

- Password con scrypt (64 MiB di memoria, parametri equivalenti alle indicazioni OWASP) e sale casuale; i parametri sono scritti nell'hash, quindi si possono alzare senza invalidare le password già salvate (al primo accesso riuscito l'hash vecchio viene rifatto più forte).
- Regole: almeno 12 caratteri (massimo 128), maiuscole, minuscole e cifre; vietati i caratteri ripetuti più di 3 volte di fila, le parole banali o legate al sito (`password`, `qwerty`, `turni`, `ufficio`, `admin`...) e il proprio nome utente.
- Verifica a due passaggi (TOTP, RFC 6238) obbligatoria per l'admin a ogni sessione; prima di completarla l'admin non può leggere né modificare nulla. Il codice di prova `000000` esiste solo con `INSECURE_LOCAL=1` (la «modalità di prova»), e il server **non parte** se `INSECURE_LOCAL=1` è usato fuori da 127.0.0.1, con `NODE_ENV=production`, con un nome di sito in `ALLOWED_HOSTS` o dietro un proxy (`TRUST_PROXY=1`): così non può diventare una porta aperta online. Quando la modalità è attiva compare in alto il segnale rosso «Modalità di prova» e la schermata della verifica lo dice.
- Blocco dell'account per 15 minuti dopo 5 password errate (vale anche con la password giusta); limite di 10 tentativi ogni 15 minuti per indirizzo, qualunque nome si provi; tempi di risposta uniformi (nemmeno un nome inesistente si distingue). I messaggi dicono quanto aspettare. Una nuova password scelta con un nuovo codice sblocca subito l'account. Blocchi e tentativi falliti finiscono nel registro.
- Anche i codici sbagliati della verifica a due passaggi hanno un limite per account (8 ogni 15 minuti), non solo per indirizzo: chi conosce la password non può provare i codici cambiando indirizzo.
- Registrazione solo con invito monouso: nel database resta solo l'hash, scade dopo 7 giorni, il nuovo invito annulla il precedente. Reimpostare un accesso chiude tutte le sessioni di quella persona. Per le registrazioni contano solo i codici di invito sbagliati (10 ogni ora per indirizzo): chi si registra bene non viene fermato, così in ufficio, dove tutti escono dallo stesso indirizzo, ci si può registrare in tanti nello stesso giorno.

### Sessioni

- Token casuale di 256 bit salvato come hash; cookie `HttpOnly`, `SameSite=Strict`, `Secure` con prefisso `__Host-` online.
- Durata massima: 1 ora per l'admin, 8 per gli operatori. **Inattività**: l'admin esce dopo 15 minuti senza azioni, gli operatori dopo 1 ora. Le richieste automatiche della pagina (controllo delle novità) non contano come attività.
- Al massimo 2 sessioni insieme per l'admin e 4 per gli operatori: le più vecchie si chiudono. Alla scadenza il browser torna alla pagina di accesso.

### Rete e richieste

- Il sito risponde solo ai nomi indicati in `ALLOWED_HOSTS` (contro il "DNS rebinding"); online la variabile è obbligatoria.
- Chi cambia dati deve venire dal sito stesso: controllo di `Sec-Fetch-Site` e `Origin` (anche `Origin: null` è rifiutata) più token CSRF per sessione; vale anche per le rotte pubbliche.
- Limite di 1200 richieste al minuto per indirizzo (poi 429 con scritto quanto aspettare): in ufficio tutti escono dallo stesso indirizzo e ogni salvataggio nella griglia ne fa una decina; dietro un proxy si usa l'indirizzo vero solo con `TRUST_PROXY=1` (ultimo valore di `X-Forwarded-For`, non falsificabile da chi chiama).
- Sono accettati solo indirizzi che cominciano con `/`: la forma assoluta (`GET http://altro-sito/`) viene rifiutata.
- Tempi massimi per intestazioni (15 s) e richieste (30 s), intestazioni al massimo 16 KB, 300 connessioni insieme: contro i rallentamenti voluti. Indirizzi oltre 2048 caratteri e corpi non JSON rifiutati; il corpo deve essere un oggetto JSON; limite di 2 MB.
- Intestazioni: `Content-Security-Policy` con tutto vietato tranne lo stesso sito (niente script o stili in linea, niente `unsafe-*`), `frame-ancestors 'none'`, `object-src 'none'`, `Cross-Origin-*` (opener, resource, embedder), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store`; HSTS e `upgrade-insecure-requests` online.
- Nessun `innerHTML` con dati dinamici; si servono solo i file del sito, di tipo noto, mai nascosti, con protezione dall'uscita dalla cartella.

### Dati e controllo

- Ogni operatore vede solo i propri incarichi e le proprie assenze; tutte le funzioni di gestione richiedono un coordinatore (assoluto o relativo) con verifica a due passaggi completata.
- Gli avvisi a chi sostituisce un collega dicono l'incarico (giorno, fascia, tipo, ore), al posto di chi e il motivo dell'assenza (scelta della coordinatrice: chi sostituisce deve sapere perché). Il motivo può riguardare la salute, quindi va scritto senza dettagli sanitari; l'avviso lo vede solo chi sostituisce. Ognuno legge e segna come «visti» solo i propri avvisi (un id di un altro operatore non ha effetto) e ogni «Ho visto» finisce nel registro.
- Salvare, togliere e ripristinare la configurazione sono operazioni solo della coordinatrice (con verifica a due passaggi). Togliere o ripristinare chiede di scrivere una frase («TOGLI TUTTO», «RIPRISTINA») che controlla anche il server, quindi una richiesta sbagliata non fa niente. Prima di cambiare il server salva una copia in `backup/` (file della configurazione e copia del database) e, se la copia non riesce, non cambia niente. Il file da ripristinare viene controllato voce per voce (tipi, limiti, date, riferimenti tra le voci, controllo di integrità): se c'è un solo problema non si cambia nulla, e il cambio è tutto o niente. Il registro delle modifiche non si cancella né si sostituisce mai, e ogni operazione vi resta scritta. Il file salvato contiene nomi e motivi delle assenze (a volte di salute): va conservato come un documento riservato.
- Un operatore disattivato non può più entrare (nemmeno con una sessione già aperta, che viene chiusa) e non può chiedere assenze. I giorni di chiusura li legge chiunque abbia fatto l'accesso, li cambia solo la coordinatrice.
- Il riepilogo mensile è solo per la coordinatrice con verifica a due passaggi completata. I motivi delle assenze (anche «Malattia» o «Visita medica») compaiono solo se si attiva la casella, che a ogni apertura della pagina torna spenta: così la stampa non li rivela per sbaglio.
- Ogni richiesta di assenza va approvata dall'admin; l'operatore che annulla o ritira una richiesta fa comparire un avviso alla coordinatrice.
- Quando un coordinatore approva, rifiuta, inserisce o annulla un'assenza, la persona riceve un avviso con l'esito, i giorni, chi ha deciso (nome e livello) e, solo per i rifiuti, la nota scritta. La motivazione per superare il massimale resta al coordinamento. L'avviso nasce nella stessa transazione della decisione e una chiave unica nel database impedisce i doppioni; ognuno legge e chiude solo i suoi.

### Due coordinatori

Le regole complete e le rotte sono in [RUOLI.md](RUOLI.md). Quello che conta per la sicurezza:

- Tutti e due i coordinatori sono «admin» per il sito: verifica a due passaggi obbligatoria, 1 ora di sessione e 15 minuti di inattività, al massimo 2 sessioni, blocco dopo 5 password sbagliate.
- **Un solo coordinatore assoluto**, creato da terminale: un secondo è rifiutato dal programma e da un indice unico nel database. Due trigger impediscono un coordinatore senza livello, un operatore con un livello e un assoluto nei turni. **Un solo relativo attivo** per volta.
- Solo l'assoluto gestisce i coordinatori (invito, disattivazione, nuovo accesso) e decide le assenze del relativo. Il relativo non può approvarsi un'assenza in nessun modo: decidendo la sua richiesta, inserendosela «a mano», usando il gruppo di un'altra richiesta, annullando da coordinatore le sue assenze passate o ripristinando un file di configurazione che gliene dà di nuove (il ripristino in quel caso lo può fare solo l'assoluto). Non vede e non chiude gli avvisi del coordinamento che riguardano lui.
- Un coordinatore non si cancella: si disattiva. Da disattivato le sue sessioni si chiudono subito, l'accesso risponde come a una password sbagliata e, anche se una sessione restasse nel database, non vale.
- L'invito del relativo funziona come quello degli operatori (monouso, 7 giorni, nel database solo l'hash, il nuovo annulla il vecchio). Un invito da operatore non tocca mai l'account di un coordinatore. Ridare l'accesso al relativo rifà anche la verifica a due passaggi.
- Due coordinatori che decidono insieme la stessa richiesta: vince il primo, il secondo riceve «già decisa» con chi e quando; nessun doppio effetto né doppio avviso.
- Il registro dice sempre chi (nome e livello) ha deciso, inserito o annullato, anche scritto dentro la riga.
- Registro a catena di hash (SHA-256) con trigger che vietano UPDATE e DELETE. Il server lo controlla all'avvio e ogni 6 ore: se risulta alterato la coordinatrice vede un avviso rosso in ogni schermata e il server scrive un errore nel log. `npm run verifica-registro` lo controlla a mano.
- Query sempre parametrizzate. L'import Excel limita la dimensione decompressa, scarta le celle lontane dall'angolo del foglio e legge l'XML in tempo proporzionale alla dimensione: un file costruito apposta (milioni di celle aperte e mai chiuse) prima poteva bloccare il server per circa 17 minuti, ora ci vogliono pochi millisecondi. File rotti o troppo grandi danno un errore chiaro. Il file del database e i backup si creano con permessi riservati (0600/0700 su Linux).
- Nessuna dipendenza esterna (solo Node.js): nessuna catena di fornitura da controllare.

## Da fare quando si va online (non lo può fare il programma)

- **Chiedere all'IT il permesso di usare un servizio esterno** (punto della scaletta) e scegliere un fornitore con regione UE.
- HTTPS obbligatorio (proxy o certificato del fornitore, TLS 1.2 o superiore). Impostare `ALLOWED_HOSTS="nome.del.sito"`, `TRUST_PROXY=1` se c'è un proxy davanti, `NODE_ENV=production`; **`INSECURE_LOCAL` non va mai impostato online**.
- Avviare il server con un utente senza privilegi, con il firewall aperto solo sulle porte necessarie, aggiornamenti del sistema attivi e disco cifrato.
- Cambiare la password del coordinatore assoluto con `npm run reimposta-password` (con `ADMIN_LOGIN` e `ADMIN_PASSWORD` nell'ambiente) prima di mettere dati veri e conservare la chiave TOTP in un luogo sicuro. Il coordinatore relativo **non** può ridare l'accesso all'assoluto: se l'assoluto perde il telefono serve il terminale del server (`AZZERA_VERIFICA=1 npm run reimposta-password`), quindi chi gestisce il server deve sapere come farlo.
- Backup ogni giorno (`npm run backup`), copiati cifrati **fuori dal server**; provare almeno una volta il ripristino. Controllare ogni giorno `npm run verifica-registro` e far suonare un allarme se fallisce.
- GDPR: informativa agli operatori, registro dei trattamenti, titolare del trattamento, tempi di conservazione di assenze e registro. Le assenze possono rivelare dati sulla salute: per questo tra i motivi non ci sono «Malattia» e «Visita medica» (restano Ferie, Permesso, Assenza, Altro) e il server rifiuta i motivi che contengono parole di salute (malattia, visita medica, ospedale, terapia, covid, influenza, febbre, infortunio…); alla coordinatrice basta sapere che c'è un'assenza.
- Far fare a una persona esperta una prova di intrusione prima dell'uso con dati reali.

## Prove fatte

Il 25/11/2026 ho fatto un penetration test completo del sito in locale (su una copia dei dati). I test restano nel progetto e girano con `npm test`:

- `test/penetrazione.test.js`: 39 attacchi. Accessi (ogni rotta senza accesso, senza verifica a due passaggi, da operatore e da admin), richieste da altri siti (CSRF, Origin, form classici), nome del sito (Host), iniezioni SQL in ogni parametro, 40 tipi di corpo malformato su ogni rotta che scrive, percorsi dei file e metodi strani, richieste HTTP fuori norma (smuggling, intestazioni enormi, JSON annidato 200.000 volte), limiti dei tentativi e finto indirizzo con X-Forwarded-For, sessioni (fissazione, logout, durata, inattività), inviti, verifica a due passaggi, file Excel ostili (zip bomba, offset falsi, caratteri XML fuori misura, XXE, file costruito per bloccare il lettore), gare tra richieste fatte insieme, partenza del server in modalità non sicura, cookie e HSTS online, manomissione del registro.
- `test/robustezza.test.js`: simulazione di 40 gestioni casuali da 120 operazioni con 7 regole controllate dopo ogni passo, riepilogo mensile contro un conteggio indipendente, ore di verde e rotazione su migliaia di casi, date, Excel andata e ritorno, comandi da terminale, database della versione precedente.
- Prova nel browser vero (Edge) con clic reali su un intero giro: richiesta, approvazione, sostituzione, avviso, annullamento, riepilogo, HTML ostile nei nomi, larghezze da 360 a 1440 pixel, accessibilità di base. Non è nel progetto perché usa il browser installato.

Cosa ha trovato (tutto corretto):

- il pulsante «Ho un codice di invito» nella schermata di accesso non faceva niente (passava alla funzione l'evento del clic al posto del codice): trovato nel collaudo fatto con il browser, ora c'è un test fisso;
- troppe registrazioni dallo stesso indirizzo venivano fermate anche se riuscivano, e i messaggi di blocco non dicevano quanto aspettare;
- partendo da zero a mano, una cella con una scritta personale (per esempio «Numero verde» su un verde, o «Formazione» su un «altro») dopo «Esporta Excel» e «Importa» diventava uno sportello, e le ore di una riga potevano cambiare di mezz'ora. Ora la scritta si adatta al tipo, uno sportello non può chiamarsi come un altro tipo, e il totale di ore di ogni riga resta uguale;
- accettare una proposta di rotazione poteva dare «Errore interno» e non applicare niente: un incarico che non si riusciva a riassegnare restava a chi lo aveva, ma la rotazione non lo contava, e a un'altra persona poteva toccare un secondo incarico nella stessa fascia. Ora la rotazione controlla che nessuno finisca in due incarichi insieme, dice quali incarichi non riassegna e perché, e se la griglia cambia dopo il calcolo il messaggio chiede di ricalcolare la proposta;
- un file Excel costruito apposta poteva bloccare il server per minuti (lettura a tempo quadratico);
- file Excel rotti o enormi davano un errore interno invece di un messaggio chiaro;
- date non valide in alcuni indirizzi e un campo mancante nell'inserimento delle assenze davano errore interno;
- i codici sbagliati della verifica a due passaggi erano limitati solo per indirizzo;
- richieste con indirizzo in forma assoluta venivano accettate;
- una persona scelta come sostituto poteva risultare assente lo stesso giorno e restava assegnata;
- con la sessione scaduta a metà di un cambio schermata la pagina restava vuota invece di tornare all'accesso;
- sotto i 370 pixel di larghezza le pagine della coordinatrice sforavano a destra.

Il 26/11/2026, con l'arrivo dei due coordinatori:

- `test/penetrazione-ruoli.test.js`: 11 attacchi dal sito vero. Il relativo che prova ad approvarsi l'assenza (richiesta normale, inserimento diretto, gruppo manomesso, id strani nell'indirizzo, campi inventati nel corpo, file di ripristino fatto apposta, uscire e rientrare dai turni), ad agire sull'account dell'assoluto e a gestire i coordinatori; un operatore che legge avvisi, richieste e coordinatori altrui; verifica a due passaggi e token anti-CSRF per il relativo anche nelle funzioni da operatore; sessioni del coordinatore disattivato; inviti riusati, scaduti o indovinati; secondo assoluto e secondo relativo; due coordinatori che decidono e annullano insieme; nomi lunghi o ostili; comandi da terminale. Le rotte nuove sono anche nell'elenco di `test/penetrazione.test.js`, quindi passano da tutti gli attacchi generali (senza accesso, senza verifica, CSRF, corpi malformati, numeri enormi).
- `test/ruoli.test.js`: 20 prove delle regole (permessi, turni del relativo, avvisi di esito, migrazione di database vecchi con dati, configurazione ed Excel con il relativo nei turni). La simulazione casuale di `test/robustezza.test.js` controlla anche, dopo ogni operazione, che ogni esito abbia il suo avviso e mai due.
- **Prova di mutazione**: ho tolto una alla volta 31 regole (in una copia del programma) e ogni volta i test sono diventati rossi.
- Migrazione provata su una copia del database vero: conteggi uguali in tutte le tabelle, integrità, vincoli e registro a posto, accesso funzionante.

Cosa è venuto fuori (tutto corretto):

- un file di ripristino fatto a mano poteva dare al relativo assenze approvate: ora in quel caso il ripristino lo fa solo l'assoluto;
- disattivare la riga dei turni chiudeva le sessioni di qualunque account collegato, quindi anche del relativo che esce dai turni: ora solo quelle degli operatori;
- un operatore con un codice uguale al nome utente di un coordinatore (per esempio «coordinatrice») non riusciva a registrarsi e riceveva un errore generico: ora quel codice non si può dare, l'importazione Excel lo evita e la registrazione lo spiega;
- dopo un ripristino tutte le assenze risultavano decise da chi ripristinava: ora chi aveva deciso resta lo stesso, se l'assenza c'era già.

## Limiti noti

- Il limite dei tentativi è in memoria: si azzera al riavvio del server e vale per ogni singola copia del programma.
- La chiave della verifica a due passaggi è salvata in chiaro nel database: chi ruba il database può generare i codici. Il rimedio è cifrarla con una chiave tenuta fuori dal database (da fare con la messa online).
- Gli operatori accedono con codice e password, senza verifica a due passaggi.
- Un codice della verifica a due passaggi resta valido per circa 90 secondi e si può riusare in quel tempo (non c'è un controllo contro il riuso). Chi lo vede mentre lo si digita e conosce già la password può entrare.
- Il coordinatore relativo può fare tutto il lavoro dell'assoluto, compresi «Togli tutto» e «Ripristina da file» (è stato chiesto così). Sono le due azioni più pericolose: se si vuole, si possono riservare all'assoluto cambiando una riga per ciascuna in `src/servizi/configurazione.js`.
- Chi riceve il codice per ridare l'accesso al relativo sceglie password e verifica a due passaggi: il codice va consegnato di persona o per un canale fidato, come quelli degli operatori.
- Chi conosce il nome utente dell'admin può bloccarne l'account per 15 minuti sbagliando 5 volte la password; è una scelta: preferisco bloccare piuttosto che lasciare tentare. Il rimedio è `npm run reimposta-password`, che sblocca.
- La prova è stata fatta in locale: mancano HTTPS vero, proxy, firewall e il server online, che vanno provati a parte (vedi sopra).
- Il registro a catena scopre una modifica o una cancellazione nel mezzo, ma chi ha pieno accesso al database potrebbe ricalcolare la catena o togliere le ultime righe: per questo conviene tenere copie del registro nei backup fuori dal server.
