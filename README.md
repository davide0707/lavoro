# Turni ufficio

Sito web per il coordinamento (coordinatore assoluto e coordinatore relativo) e gli operatori: settimane tipo su 3 settimane in ciclo continuo,
assenze con massimale, riassegnazione proposta di numero verde / linea rossa / reception, ciclo di 3 settimane che si ripete sempre uguale.

Nessuna dipendenza esterna: solo Node.js 22.13 o superiore (database SQLite integrato).

## Avvio in locale

```bash
npm run seed                                   # 15 operatori di prova (facoltativo)
ADMIN_LOGIN=coordinatrice ADMIN_PASSWORD='CampanaBlu-Tramonto-52' npm run crea-admin
INSECURE_LOCAL=1 npm start                     # http://127.0.0.1:3000
npm test
```

`INSECURE_LOCAL=1` serve solo in locale (senza HTTPS il cookie non può essere `Secure`). Online l'HTTPS è obbligatorio.
Al primo accesso l'admin configura la verifica a due passaggi (app di autenticazione, inserimento manuale della chiave).

## Comandi e variabili d'ambiente

| Comando | A cosa serve |
| --- | --- |
| `npm run crea-admin` | crea il **coordinatore assoluto** (`ADMIN_LOGIN`, `ADMIN_PASSWORD`); ce n'è uno solo. Il coordinatore relativo si invita poi dal sito (Persone → Coordinatori) |
| `npm run reimposta-password` | cambia la password di un coordinatore e chiude le sue sessioni (con `AZZERA_VERIFICA=1` azzera anche la verifica a due passaggi) |
| `npm run dati-demo` | crea 15 operatori inventati e tre settimane tipo coerenti in `data/demo.sqlite` (mai sul database vero) per fare dimostrazioni |
| `npm run backup` | copia coerente del database (`BACKUP_DIR`, di solito `backup/`) |
| `npm run verifica-registro` | controlla che il registro delle modifiche non sia stato alterato |

| Variabile | Significato |
| --- | --- |
| `PORT`, `HOST`, `DB_PATH` | porta (3000), indirizzo (127.0.0.1) e file del database |
| `INSECURE_LOCAL=1` | modalità di prova, solo su questo computer: niente HTTPS e codice `000000` per la verifica; il server non parte fuori da 127.0.0.1, con `ALLOWED_HOSTS` o `TRUST_PROXY`, né in produzione |
| `ALLOWED_HOSTS` | online, obbligatoria: i nomi del sito (per esempio `turni.esempio.it`) |
| `TRUST_PROXY=1` | c'è un proxy HTTPS davanti: si usa l'indirizzo vero di chi chiama |
| `NODE_ENV=production` | disattiva sempre la modalità locale |

Le misure di sicurezza e quello che va fatto online sono in [docs/SICUREZZA.md](docs/SICUREZZA.md).

## Test

`npm test` lancia tutto (circa 25 secondi, nessuna installazione):

- `test/dominio.test.js`, `test/servizi.test.js`, `test/http.test.js`: le regole del programma, i servizi e le rotte;
- `test/sicurezza.test.js` e `test/penetrazione.test.js`: protezioni e attacchi (vedi [docs/SICUREZZA.md](docs/SICUREZZA.md));
- `test/robustezza.test.js`: simulazioni casuali (si possono ripetere con lo stesso seme), date, calcoli, Excel, comandi da terminale;
- `test/verde-rosso.test.js`: verde a pezzi da 1,5 h o 3 h, ore avanzate a una persona sola, giretto, linea rossa non spezzata, pezzo cambiabile, una linea rossa ogni mattina;
- `test/manuale.test.js`: il coordinamento che parte da zero senza Excel, a mano fino ad assenza, sostituzione, riepilogo, rotazione e salvataggio, e andata e ritorno con l'Excel;
- `test/rotazione.test.js`: la proposta di rotazione si applica sempre, nessuno finisce in due incarichi nella stessa fascia, e se la griglia cambia dopo il calcolo il messaggio dice di ricalcolarla;
- `test/ruoli.test.js` e `test/penetrazione-ruoli.test.js`: i due coordinatori, chi può fare cosa, gli avvisi di esito e i tentativi di aggirare i permessi (regole in [docs/RUOLI.md](docs/RUOLI.md));
- `test/cliente.test.js`: controlla che i file in `public/` (uno per schermata, elencati in `index.html`) siano scritti correttamente.

## Regole implementate

| Regola (scaletta) | Dove |
| --- | --- |
| 3 settimane tipo, dalla 4a si ricomincia dalla 1a | `src/domain/ciclo.js` |
| Assenza giorno intero / mattina / pomeriggio | `src/domain/assenze.js` |
| **Ogni richiesta di assenza va approvata dall'admin** (l'operatore scrive il motivo, l'admin la vede segnalata con motivo, massimale e incarichi lasciati); oltre il massimale serve una motivazione scritta, tutto nel registro | `src/servizi/assenze.js`, `public/*.js` |
| Nessun doppione: giorno intero + mattina (o richieste sovrapposte) sono rifiutati; l'admin può annullare qualsiasi assenza | `src/servizi/assenze.js` |
| Verde: chi sostituisce prende **un pezzo da 1,5 h oppure da 3 h, mai altro** (la durata del pezzo si cambia in Impostazioni). I pezzi vanno a più persone possibile: 3 ore diventano 1,5 + 1,5; il pezzo da 3 ore solo se i pezzi sono più delle persone. Le ore che non fanno un pezzo intero (la mezz'ora di 2 ore, o 1 ora) le prende una persona sola: chi ha già un pezzo, altrimenti chi ha meno ore. **Giretto**: chi nel ciclo è stato coperto da un collega viene proposto per primo quando è il collega a mancare, così gli restituisce le ore (a fine ciclo il conto riparte da zero). Tetto 3 h a testa; se entro il tetto non si coprono tutti i pezzi propone anche la versione oltre il tetto | `src/domain/riassegnazione.js` |
| Linea rossa (verde + rossa): **non si spezza**, la prende una persona sola con le sue ore di verde, scelta tra chi ne ha fatte meno e ha spazio sotto il tetto. Con 5 linee rosse a settimana ce n'è una ogni mattina e la griglia segnala le mattine senza | `src/servizi/programma.js` |
| Reception: propone chi ne ha fatte meno | `src/domain/riassegnazione.js` |
| Sportelli: solo consigli, nessuna modifica automatica | `src/domain/riassegnazione.js` |
| Nulla viene applicato senza conferma dell'admin | `src/servizi/programma.js` |
| Ogni incarico scoperto si decide voce per voce (sostituito o lasciato scoperto); le decisioni si annullano e spariscono se l'assenza viene annullata | `src/servizi/programma.js`, `src/servizi/coperture.js` |
| Migliore scelta per ogni incarico, con i motivi (libero, conosce l'incarico, meno sostituzioni) | `src/domain/riassegnazione.js` (`classificaCandidati`) |
| Griglia "Mostra cambiamenti": frecce dalle assenze ai sostituti e per gli incarichi spostati; storia di ogni cella | `public/*.js`, `src/servizi/storico.js` |
| Impostazioni spiegate: effetto di ogni valore prima di salvare, controllo delle settimane tipo (ore di verde, linee rosse, reception) | `public/*.js`, `src/servizi/programma.js` |
| **Avviso a chi sostituisce**: quando la coordinatrice conferma una sostituzione, l'operatore trova l'incarico in più in cima alla sua pagina (si aggiorna da sola ogni 30 secondi) e preme «Ho visto»; la coordinatrice vede accanto al nome se l'ha visto o se non ha l'accesso e va avvisato di persona; se la decisione viene annullata dopo che l'ha visto, arriva «non devi più farlo». L'avviso dice l'incarico, al posto di chi e il motivo dell'assenza | `src/servizi/notifiche.js`, `public/*.js` |
| **Riepilogo mensile stampabile**: per ogni operatore giorni di assenza, ore di numero verde (griglia più ore extra), linee rosse, reception, sportelli e sostituzioni; segnala cosa è ancora da decidere; il dettaglio giorno per giorno e i motivi delle assenze si stampano solo se si attivano le caselle | `src/servizi/riepilogo.js`, `public/*.js` |
| **Salva e ripristina** (Impostazioni): «Salva configurazione» scarica un file con operatori, griglia, assenze, decisioni, impostazioni e chiusure (senza password né accessi); «Togli tutto» svuota (serve scrivere la frase); «Ripristina da file» rimette un file salvato, dopo l'anteprima. Prima di ogni cambio il server salva da solo una copia in `backup/`; il registro non si cancella mai | `src/servizi/configurazione.js`, `public/*.js` |
| **Giorni di chiusura**: le feste nazionali (con la Pasquetta calcolata) e le chiusure che la coordinatrice aggiunge in Impostazioni (ponti, feste del paese). In quei giorni non ci sono incarichi né scoperti, non si chiedono assenze, il riepilogo non li conta | `src/domain/festivi.js`, `src/servizi/chiusure.js`, `src/servizi/calendario.js` |
| **Operatori disattivati**: invece di cancellarli si disattivano (non entrano più, spariscono da griglia e proposte, le sostituzioni future tornano da decidere, lo storico resta); si possono riattivare | `src/servizi/programma.js` |
| Le persone sono in **ordine alfabetico** in tutte le liste, nella griglia e nell'Excel esportato; la posizione serve solo a collegare le righe «OPERATORE n» di un file Excel | `src/servizi/programma.js` |
| **Controlli sulla griglia**: contatori (verde 41 h su 36, linee rosse, reception), in fondo i **totali di ogni giorno** (ore di verde, linea rossa e reception, con la scritta «manca» o «di troppo» se non sono una al giorno), celle in rosso se uno supera il tetto o due persone hanno la stessa reception o linea rossa, avvisi prima di stampare o esportare. Sono avvisi, non blocchi | `src/servizi/programma.js`, `public/*.js` |
| La griglia dice che si sta modificando il **modello** (vale ogni 3 settimane); chi cambia una cella di un assente deve confermare | `public/*.js` |
| **Cicli dell'anno**: ogni ciclo di 3 settimane si ripete uguale: le persone sanno già cosa fare, quindi la schermata «Rotazione» non c'è più (la griglia si può sempre cambiare a mano). Il menu in cima alla griglia elenca i cicli da gennaio di quest'anno alla fine dell'anno prossimo, divisi per anno e numerati da 1 ogni anno (un ciclo è dell'anno in cui comincia); a Capodanno le settimane continuano 1-2-3 senza fermarsi e l'anno nuovo compare da solo: scegliendone uno la griglia mostra le date vere di quelle settimane, le feste e le assenze approvate; «Torna a oggi» riporta al ciclo in corso | `public/griglia.js` |
| Percorso unico per le assenze: approvi → «questa assenza lascia N incarichi da coprire» → «Decidi ora» → proposte | `public/*.js` |
| Operatore: settimana a schede, assenze anche su più giorni, risposta della coordinatrice visibile (anche il "no") | `public/*.js`, `src/servizi/assenze.js` |
| Import/export Excel, stampa PDF, immagine PNG. L'import vuole fogli chiamati «SETT. TIPO 1/2/3», le persone nella colonna A dalla riga 8 («OPERATORE 1», «OPERATORE 2»… oppure i nomi), gli incarichi nelle colonne B-K e le ore di verde nella colonna M. **Gli operatori che mancano li crea l'importazione** («OPERATORE n» sempre; i nomi veri solo se il programma è vuoto). «Scarica modello» dà un file vuoto già nel formato giusto. Il tipo di incarico si riconosce dal testo della cella: VERDE, VERDE ROSSO, RECEPTION (anche «RECEPTION 2»), ALTRO o solo X, qualsiasi altro testo è uno sportello col suo nome. Le ore stanno per riga (colonna M) e si dividono tra le celle di verde della riga senza cambiare il totale | `src/servizi/excel.js`, `src/domain/incarichi.js`, `public/*.js` |
| **Due coordinatori**: l'**assoluto** è responsabile di tutto il sistema, non è nei turni (la sua assenza non conta) e gestisce i coordinatori; il **relativo** fa tutte le mansioni di gestione (assenze, richieste, proposte, griglia), può stare o no nei turni (interruttore «Partecipo ai turni») e se si assenta chiede l'autorizzazione all'assoluto, che è l'unico a decidere le sue assenze. Se due coordinatori decidono la stessa richiesta, vale la prima e l'altro vede un messaggio chiaro | `src/servizi/ruoli.js`, `src/servizi/coordinatori.js`, `docs/RUOLI.md` |
| **Da operatore a relativo**: l'assoluto, dalla scheda di una persona in «Persone», può far diventare coordinatore relativo chi ha già il suo accesso; tiene nome utente e password e resta nei turni | `src/servizi/coordinatori.js` |
| **Avviso di esito all'operatore**: quando un coordinatore approva o rifiuta una richiesta (o inserisce/annulla un'assenza) l'operatore trova un avviso con l'esito, i giorni, chi ha deciso e la nota; compare in «Avvisi», nel numero della barra in basso e in cima a «Turni», e si aggiorna da solo ogni 30 secondi | `src/servizi/notifiche.js`, `public/operatore.js` |
| **Grafica a due forme** (telefono sotto i 720 px e computer) con un solo sistema di componenti, colori e icone SVG (niente emoji), tema chiaro/scuro e testo grande. Sul telefono: barra in basso, titolo in alto, finestre che salgono dal basso, elenchi a schede, griglia per giorno o per persona, operatore con Turni · Assenze · Avvisi. Regole in [docs/DESIGN.md](docs/DESIGN.md) | `public/*.js`, `public/*.css` |
| Si può partire da zero senza Excel: operatori a mano (uno alla volta o tanti insieme) e incarichi cella per cella. La scritta di una cella si adatta al tipo, così esportare e reimportare non cambia niente | `src/domain/incarichi.js`, `src/servizi/programma.js` |

Il massimale conta gli operatori assenti **per fascia** (mattina e pomeriggio separatamente): un'assenza di giorno intero
pesa su entrambe. Una richiesta in attesa o rifiutata non conta e non lascia incarichi da coprire: succede solo dopo l'approvazione.

Le **ore extra** sono le ore di numero verde fatte in più da chi sostituisce un collega (si contano quando si conferma la sostituzione): la
le proposte di sostituzione ne tengono conto: a parità, viene proposto prima chi ne ha fatte meno nelle 3 settimane.

## Sicurezza

Vedi [docs/SICUREZZA.md](docs/SICUREZZA.md).

## Dati personali

I file Excel con i nomi del personale **non vanno nel repository** (`.gitignore` li esclude). I dati di prova usano nomi inventati.
