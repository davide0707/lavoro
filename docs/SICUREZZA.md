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

- Ogni operatore vede solo i propri incarichi e le proprie assenze; tutte le funzioni di gestione richiedono il ruolo admin con verifica a due passaggi completata.
- Gli avvisi a chi sostituisce un collega dicono l'incarico (giorno, fascia, tipo, ore), al posto di chi e il motivo dell'assenza (scelta della coordinatrice: chi sostituisce deve sapere perché). Il motivo può riguardare la salute, quindi va scritto senza dettagli sanitari; l'avviso lo vede solo chi sostituisce. Ognuno legge e segna come «visti» solo i propri avvisi (un id di un altro operatore non ha effetto) e ogni «Ho visto» finisce nel registro.
- Salvare, togliere e ripristinare la configurazione sono operazioni solo della coordinatrice (con verifica a due passaggi). Togliere o ripristinare chiede di scrivere una frase («TOGLI TUTTO», «RIPRISTINA») che controlla anche il server, quindi una richiesta sbagliata non fa niente. Prima di cambiare il server salva una copia in `backup/` (file della configurazione e copia del database) e, se la copia non riesce, non cambia niente. Il file da ripristinare viene controllato voce per voce (tipi, limiti, date, riferimenti tra le voci, controllo di integrità): se c'è un solo problema non si cambia nulla, e il cambio è tutto o niente. Il registro delle modifiche non si cancella né si sostituisce mai, e ogni operazione vi resta scritta. Il file salvato contiene nomi e motivi delle assenze (a volte di salute): va conservato come un documento riservato.
- Un operatore disattivato non può più entrare (nemmeno con una sessione già aperta, che viene chiusa) e non può chiedere assenze. I giorni di chiusura li legge chiunque abbia fatto l'accesso, li cambia solo la coordinatrice.
- Il riepilogo mensile è solo per la coordinatrice con verifica a due passaggi completata. I motivi delle assenze (anche «Malattia» o «Visita medica») compaiono solo se si attiva la casella, che a ogni apertura della pagina torna spenta: così la stampa non li rivela per sbaglio.
- Ogni richiesta di assenza va approvata dall'admin; l'operatore che annulla o ritira una richiesta fa comparire un avviso alla coordinatrice.
- Registro a catena di hash (SHA-256) con trigger che vietano UPDATE e DELETE. Il server lo controlla all'avvio e ogni 6 ore: se risulta alterato la coordinatrice vede un avviso rosso in ogni schermata e il server scrive un errore nel log. `npm run verifica-registro` lo controlla a mano.
- Query sempre parametrizzate. L'import Excel limita la dimensione decompressa, scarta le celle lontane dall'angolo del foglio e legge l'XML in tempo proporzionale alla dimensione: un file costruito apposta (milioni di celle aperte e mai chiuse) prima poteva bloccare il server per circa 17 minuti, ora ci vogliono pochi millisecondi. File rotti o troppo grandi danno un errore chiaro. Il file del database e i backup si creano con permessi riservati (0600/0700 su Linux).
- Nessuna dipendenza esterna (solo Node.js): nessuna catena di fornitura da controllare.

## Da fare quando si va online (non lo può fare il programma)

- **Chiedere all'IT il permesso di usare un servizio esterno** (punto della scaletta) e scegliere un fornitore con regione UE.
- HTTPS obbligatorio (proxy o certificato del fornitore, TLS 1.2 o superiore). Impostare `ALLOWED_HOSTS="nome.del.sito"`, `TRUST_PROXY=1` se c'è un proxy davanti, `NODE_ENV=production`; **`INSECURE_LOCAL` non va mai impostato online**.
- Avviare il server con un utente senza privilegi, con il firewall aperto solo sulle porte necessarie, aggiornamenti del sistema attivi e disco cifrato.
- Cambiare la password dell'admin con `npm run reimposta-password` (con `ADMIN_LOGIN` e `ADMIN_PASSWORD` nell'ambiente) prima di mettere dati veri, creare **un secondo admin** per non restare fuori se si perde il telefono con la verifica a due passaggi e conservare la chiave TOTP in un luogo sicuro.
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


## Limiti noti

- Il limite dei tentativi è in memoria: si azzera al riavvio del server e vale per ogni singola copia del programma.
- La chiave della verifica a due passaggi è salvata in chiaro nel database: chi ruba il database può generare i codici. Il rimedio è cifrarla con una chiave tenuta fuori dal database (da fare con la messa online).
- Gli operatori accedono con codice e password, senza verifica a due passaggi.
- Un codice della verifica a due passaggi resta valido per circa 90 secondi e si può riusare in quel tempo (non c'è un controllo contro il riuso). Chi lo vede mentre lo si digita e conosce già la password può entrare.
- Chi conosce il nome utente dell'admin può bloccarne l'account per 15 minuti sbagliando 5 volte la password; è una scelta: preferisco bloccare piuttosto che lasciare tentare. Il rimedio è `npm run reimposta-password`, che sblocca.
- La prova è stata fatta in locale: mancano HTTPS vero, proxy, firewall e il server online, che vanno provati a parte (vedi sopra).
- Il registro a catena scopre una modifica o una cancellazione nel mezzo, ma chi ha pieno accesso al database potrebbe ricalcolare la catena o togliere le ultime righe: per questo conviene tenere copie del registro nei backup fuori dal server.
