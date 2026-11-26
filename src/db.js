'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { IMPOSTAZIONI_DEFAULT } = require('./domain/costanti');

// avvisi per l'operatore (anche il coordinatore relativo che è nei turni), restano finché non preme "Ho visto":
// sostituzioni da fare o tolte, ed esito delle sue assenze (approvata, rifiutata, inserita o annullata da un coordinatore).
// sostituzione_id senza vincolo: la sostituzione può sparire se annullo la decisione.
// chiave: una sola notifica per esito e richiesta (così non si duplica); gruppo: i giorni chiesti insieme finiscono nella stessa
const TIPI_NOTIFICA = ['sostituzione_assegnata', 'sostituzione_tolta', 'richiesta_approvata', 'richiesta_rifiutata', 'assenza_inserita', 'assenza_annullata'];
const TABELLA_NOTIFICHE = (nome) => `CREATE TABLE IF NOT EXISTS ${nome} (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  tipo TEXT NOT NULL CHECK (tipo IN (${TIPI_NOTIFICA.map((t) => `'${t}'`).join(',')})),
  dettaglio TEXT NOT NULL,
  sostituzione_id INTEGER,
  letto_il INTEGER,
  chiave TEXT,
  gruppo INTEGER
);`;
const INDICI_NOTIFICHE = `CREATE INDEX IF NOT EXISTS ix_notifiche_operatore ON notifiche(operatore_id, letto_il);
CREATE INDEX IF NOT EXISTS ix_notifiche_sostituzione ON notifiche(sostituzione_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notifiche_chiave ON notifiche(chiave) WHERE chiave IS NOT NULL;`;

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS operatori (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  ruolo TEXT NOT NULL DEFAULT 'operatore',
  codice TEXT NOT NULL UNIQUE,
  posizione INTEGER,
  in_rotazione INTEGER NOT NULL DEFAULT 1,
  attivo INTEGER NOT NULL DEFAULT 1
);

-- ruolo 'admin' = coordinatore: livello 'assoluto' (uno solo, mai nei turni) o 'relativo' (nei turni solo se ha operatore_id attivo).
-- un coordinatore non si cancella: si disattiva (attivo = 0)
CREATE TABLE IF NOT EXISTS utenti (
  id INTEGER PRIMARY KEY,
  ruolo TEXT NOT NULL CHECK (ruolo IN ('admin','operatore')),
  login TEXT NOT NULL UNIQUE,
  operatore_id INTEGER UNIQUE REFERENCES operatori(id),
  pw_hash TEXT NOT NULL,
  totp_segreto TEXT,
  totp_attivo INTEGER NOT NULL DEFAULT 0,
  tentativi_falliti INTEGER NOT NULL DEFAULT 0,
  bloccato_fino INTEGER NOT NULL DEFAULT 0,
  creato_il INTEGER NOT NULL,
  livello TEXT CHECK (livello IN ('assoluto','relativo')),
  nome TEXT,
  attivo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inviti (
  id INTEGER PRIMARY KEY,
  codice_hash TEXT NOT NULL UNIQUE,
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  scade_il INTEGER NOT NULL,
  usato_il INTEGER,
  creato_da INTEGER NOT NULL REFERENCES utenti(id)
);

-- inviti per il coordinatore relativo: nuovo (nome e login scelti da chi invita, dentro o fuori dai turni)
-- oppure ripristino dell'accesso di uno che c'è già (utente_id). Come per gli operatori resta solo l'hash del codice
CREATE TABLE IF NOT EXISTS inviti_coordinatori (
  id INTEGER PRIMARY KEY,
  codice_hash TEXT NOT NULL UNIQUE,
  livello TEXT NOT NULL CHECK (livello IN ('relativo')),
  utente_id INTEGER REFERENCES utenti(id),
  nome TEXT,
  login TEXT,
  calendario TEXT CHECK (calendario IN ('fuori','nuovo','esistente')),
  operatore_id INTEGER REFERENCES operatori(id),
  scade_il INTEGER NOT NULL,
  usato_il INTEGER,
  creato_da INTEGER NOT NULL REFERENCES utenti(id)
);

CREATE TABLE IF NOT EXISTS sessioni (
  token_hash TEXT PRIMARY KEY,
  utente_id INTEGER NOT NULL REFERENCES utenti(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  mfa_ok INTEGER NOT NULL DEFAULT 0,
  scade_il INTEGER NOT NULL,
  creato_il INTEGER NOT NULL DEFAULT 0,
  ultimo_uso INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS comuni (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE
);

-- settimana_tipo da 1 a 3, giorno da 0 a 4 (lun-ven), fascia M o P
CREATE TABLE IF NOT EXISTS assegnazioni (
  id INTEGER PRIMARY KEY,
  settimana_tipo INTEGER NOT NULL CHECK (settimana_tipo BETWEEN 1 AND 3),
  giorno INTEGER NOT NULL CHECK (giorno BETWEEN 0 AND 4),
  fascia TEXT NOT NULL CHECK (fascia IN ('M','P')),
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('VERDE','VERDE ROSSO','RECEPTION','SPORTELLO','ALTRO')),
  etichetta TEXT NOT NULL DEFAULT '',
  ore REAL NOT NULL DEFAULT 0 CHECK (ore >= 0),
  UNIQUE (settimana_tipo, giorno, fascia, operatore_id)
);

CREATE TABLE IF NOT EXISTS assenze (
  id INTEGER PRIMARY KEY,
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  data TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('GIORNO','M','P')),
  stato TEXT NOT NULL CHECK (stato IN ('approvata','in_attesa_admin','rifiutata')),
  oltre_massimale INTEGER NOT NULL DEFAULT 0,
  motivazione TEXT,
  origine TEXT NOT NULL DEFAULT 'operatore',
  creato_il INTEGER NOT NULL,
  deciso_da INTEGER REFERENCES utenti(id),
  deciso_il INTEGER,
  motivo TEXT,
  gruppo INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_assenze_attive
  ON assenze(operatore_id, data, tipo) WHERE stato <> 'rifiutata';

CREATE TABLE IF NOT EXISTS impostazioni (
  chiave TEXT PRIMARY KEY,
  valore TEXT NOT NULL
);

-- conteggi per ciclo, servono alla rotazione
CREATE TABLE IF NOT EXISTS conteggi (
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  ciclo INTEGER NOT NULL,
  verde_ore REAL NOT NULL DEFAULT 0,
  rosso INTEGER NOT NULL DEFAULT 0,
  reception INTEGER NOT NULL DEFAULT 0,
  extra_ore REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (operatore_id, ciclo)
);

-- cosa ha deciso la coordinatrice su un incarico lasciato da un assente (una per assente, giorno e fascia):
-- 'sostituito' (con le sostituzioni collegate) oppure 'scoperto' (lasciato scoperto apposta)
CREATE TABLE IF NOT EXISTS coperture (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL,
  fascia TEXT NOT NULL CHECK (fascia IN ('M','P')),
  operatore_assente_id INTEGER NOT NULL REFERENCES operatori(id),
  tipo TEXT NOT NULL,
  etichetta TEXT NOT NULL DEFAULT '',
  esito TEXT NOT NULL CHECK (esito IN ('sostituito','scoperto')),
  proposta_id INTEGER REFERENCES proposte(id),
  deciso_da INTEGER REFERENCES utenti(id),
  deciso_il INTEGER NOT NULL,
  UNIQUE (data, fascia, operatore_assente_id)
);

-- sostituzioni decise per un giorno preciso, non toccano la settimana tipo
CREATE TABLE IF NOT EXISTS sostituzioni (
  id INTEGER PRIMARY KEY,
  data TEXT NOT NULL,
  fascia TEXT NOT NULL CHECK (fascia IN ('M','P')),
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  tipo TEXT NOT NULL,
  etichetta TEXT NOT NULL DEFAULT '',
  ore REAL NOT NULL DEFAULT 0 CHECK (ore >= 0),
  proposta_id INTEGER REFERENCES proposte(id),
  copertura_id INTEGER REFERENCES coperture(id),
  creato_il INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS proposte (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,
  data TEXT,
  dettaglio TEXT NOT NULL,
  stato TEXT NOT NULL DEFAULT 'aperta' CHECK (stato IN ('aperta','accettata','modificata','rifiutata')),
  creato_il INTEGER NOT NULL,
  deciso_da INTEGER REFERENCES utenti(id),
  deciso_il INTEGER
);

-- storia della settimana tipo cella per cella (modifiche a mano, importazioni, rotazioni)
-- la usa "Mostra cambiamenti" nella griglia. prima/dopo sono JSON {tipo, etichetta, ore} oppure NULL se la cella è vuota
CREATE TABLE IF NOT EXISTS storico_griglia (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  utente_id INTEGER,
  origine TEXT NOT NULL CHECK (origine IN ('modifica','importazione','rotazione')),
  settimana_tipo INTEGER NOT NULL,
  giorno INTEGER NOT NULL,
  fascia TEXT NOT NULL,
  operatore_id INTEGER NOT NULL,
  prima TEXT,
  dopo TEXT
);
CREATE INDEX IF NOT EXISTS ix_storico_griglia ON storico_griglia(settimana_tipo, ts);

-- avvisi per la coordinatrice: un operatore annulla un'assenza o ritira una richiesta. Restano finché non li vede
CREATE TABLE IF NOT EXISTS avvisi (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  operatore_id INTEGER NOT NULL REFERENCES operatori(id),
  dettaglio TEXT NOT NULL,
  letto_il INTEGER,
  letto_da INTEGER REFERENCES utenti(id)
);
CREATE INDEX IF NOT EXISTS ix_avvisi_non_letti ON avvisi(letto_il);

${TABELLA_NOTIFICHE('notifiche')}

-- giorni di chiusura aggiunti dalla coordinatrice (ponti, feste del paese). Le feste nazionali le calcolo, non stanno qui
CREATE TABLE IF NOT EXISTS chiusure (
  data TEXT PRIMARY KEY,
  motivo TEXT NOT NULL,
  creato_il INTEGER NOT NULL,
  creato_da INTEGER
);

-- registro delle modifiche a catena di hash: ogni riga contiene l'hash di quella prima
CREATE TABLE IF NOT EXISTS registro (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  utente_id INTEGER,
  azione TEXT NOT NULL,
  dettaglio TEXT NOT NULL,
  hash_prec TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS registro_no_update BEFORE UPDATE ON registro
BEGIN SELECT RAISE(ABORT, 'registro non modificabile'); END;
CREATE TRIGGER IF NOT EXISTS registro_no_delete BEFORE DELETE ON registro
BEGIN SELECT RAISE(ABORT, 'registro non modificabile'); END;
`;

function apri(percorso) {
  if (percorso !== ':memory:') fs.mkdirSync(path.dirname(percorso), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(percorso);
  db.exec(SCHEMA);
  // se il database viene da una versione vecchia aggiungo le colonne che mancano
  const colonne = new Set(db.prepare('PRAGMA table_info(sostituzioni)').all().map((c) => c.name));
  if (!colonne.has('etichetta')) db.exec("ALTER TABLE sostituzioni ADD COLUMN etichetta TEXT NOT NULL DEFAULT ''");
  if (!colonne.has('copertura_id')) db.exec('ALTER TABLE sostituzioni ADD COLUMN copertura_id INTEGER REFERENCES coperture(id)');
  // sessioni: mi servono creazione e ultimo uso per chiudere quelle ferme. Le vecchie scadono, basta rifare l'accesso
  const colSessioni = new Set(db.prepare('PRAGMA table_info(sessioni)').all().map((c) => c.name));
  if (!colSessioni.has('creato_il')) db.exec('ALTER TABLE sessioni ADD COLUMN creato_il INTEGER NOT NULL DEFAULT 0');
  if (!colSessioni.has('ultimo_uso')) db.exec('ALTER TABLE sessioni ADD COLUMN ultimo_uso INTEGER NOT NULL DEFAULT 0');
  // il file lo deve leggere solo chi gestisce il server
  if (percorso !== ':memory:') for (const f of [percorso, `${percorso}-wal`, `${percorso}-shm`]) { try { fs.chmodSync(f, 0o600); } catch { /* il file non esiste ancora o il sistema non supporta i permessi */ } }
  // assenze: aggiungo motivo e gruppo (i giorni chiesti insieme si approvano insieme)
  const colAssenze = new Set(db.prepare('PRAGMA table_info(assenze)').all().map((c) => c.name));
  if (!colAssenze.has('motivo')) db.exec('ALTER TABLE assenze ADD COLUMN motivo TEXT');
  if (!colAssenze.has('gruppo')) db.exec('ALTER TABLE assenze ADD COLUMN gruppo INTEGER');
  // la storia della griglia parte vuota: la ricostruisco dal registro con le modifiche fatte a mano prima
  if (!db.prepare('SELECT 1 FROM storico_griglia LIMIT 1').get()) {
    const vecchie = db.prepare("SELECT ts, utente_id, azione, dettaglio FROM registro WHERE azione IN ('cella_modificata','cella_svuotata') ORDER BY id").all();
    if (vecchie.length) {
      const insS = db.prepare('INSERT INTO storico_griglia(ts, utente_id, origine, settimana_tipo, giorno, fascia, operatore_id, prima, dopo) VALUES (?,?,?,?,?,?,?,?,?)');
      trans(db, () => {
        for (const r of vecchie) {
          const d = JSON.parse(r.dettaglio);
          const prima = statoCella(d.precedente), dopo = r.azione === 'cella_svuotata' ? null : statoCella(d);
          if (prima !== dopo) insS.run(r.ts, r.utente_id, 'modifica', d.settimana_tipo, d.giorno, d.fascia, d.operatore_id, prima, dopo);
        }
      });
    }
  }
  aggiornaUtenti(db);
  aggiornaNotifiche(db);
  const ins = db.prepare('INSERT OR IGNORE INTO impostazioni(chiave, valore) VALUES (?, ?)');
  for (const [k, v] of Object.entries(IMPOSTAZIONI_DEFAULT)) ins.run(k, JSON.stringify(v));
  return db;
}

// due coordinatori: ognuno ha un livello. Nei database di prima c'era un solo tipo di admin:
// il primo diventa l'assoluto, gli altri (se qualcuno ne aveva creato un secondo) diventano relativi
function aggiornaUtenti(db) {
  const col = new Set(db.prepare('PRAGMA table_info(utenti)').all().map((c) => c.name));
  if (!col.has('livello')) db.exec("ALTER TABLE utenti ADD COLUMN livello TEXT CHECK (livello IN ('assoluto','relativo'))");
  if (!col.has('nome')) db.exec('ALTER TABLE utenti ADD COLUMN nome TEXT');
  if (!col.has('attivo')) db.exec('ALTER TABLE utenti ADD COLUMN attivo INTEGER NOT NULL DEFAULT 1');
  if (db.prepare("SELECT 1 FROM utenti WHERE ruolo = 'admin' AND livello IS NULL").get()) {
    trans(db, () => {
      const senza = db.prepare("SELECT id FROM utenti WHERE ruolo = 'admin' AND livello IS NULL ORDER BY id").all();
      let assoluto = Boolean(db.prepare("SELECT 1 FROM utenti WHERE livello = 'assoluto'").get());
      for (const u of senza) {
        db.prepare('UPDATE utenti SET livello = ? WHERE id = ?').run(assoluto ? 'relativo' : 'assoluto', u.id);
        assoluto = true;
      }
    });
  }
  // un solo assoluto; un coordinatore ha sempre il livello, un operatore mai; l'assoluto non è mai nei turni
  const sbagliato = (r) => `(${r}.ruolo = 'admin' AND ${r}.livello IS NULL) OR (${r}.ruolo = 'operatore' AND ${r}.livello IS NOT NULL) OR (${r}.livello = 'assoluto' AND ${r}.operatore_id IS NOT NULL)`;
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_utenti_un_assoluto ON utenti(livello) WHERE livello = 'assoluto';
CREATE TRIGGER IF NOT EXISTS utenti_coerenti_ins BEFORE INSERT ON utenti WHEN ${sbagliato('NEW')}
BEGIN SELECT RAISE(ABORT, 'coordinatore non valido'); END;
CREATE TRIGGER IF NOT EXISTS utenti_coerenti_upd BEFORE UPDATE OF ruolo, livello, operatore_id ON utenti WHEN ${sbagliato('NEW')}
BEGIN SELECT RAISE(ABORT, 'coordinatore non valido'); END;`);
}

// prima le notifiche ammettevano solo le sostituzioni (un CHECK che non si può cambiare): rifaccio la tabella copiando tutto,
// dentro una transazione, e controllo che le righe siano tante quante prima
function aggiornaNotifiche(db) {
  const nuova = () => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifiche'").get()?.sql ?? '').includes("'richiesta_approvata'");
  if (!nuova()) {
    // durante la copia spengo i vincoli: una riga vecchia che punta a un operatore sparito non deve bloccare l'apertura né andare persa
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      trans(db, () => {
        if (nuova()) return;
        const presenti = new Set(db.prepare('PRAGMA table_info(notifiche)').all().map((c) => c.name));
        const colonne = ['id', 'ts', 'operatore_id', 'tipo', 'dettaglio', 'sostituzione_id', 'letto_il'].filter((c) => presenti.has(c)).join(', ');
        const prima = db.prepare('SELECT COUNT(*) n FROM notifiche').get().n;
        db.exec('DROP TABLE IF EXISTS notifiche_nuova');
        db.exec(TABELLA_NOTIFICHE('notifiche_nuova'));
        db.exec(`INSERT INTO notifiche_nuova(${colonne}) SELECT ${colonne} FROM notifiche`);
        if (db.prepare('SELECT COUNT(*) n FROM notifiche_nuova').get().n !== prima) throw new Error('copia delle notifiche non riuscita');
        db.exec('DROP TABLE notifiche');
        db.exec('ALTER TABLE notifiche_nuova RENAME TO notifiche');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
  db.exec(INDICI_NOTIFICHE);
}

// una cella in forma confrontabile (chiavi sempre nello stesso ordine)
function statoCella(x) {
  return x && x.tipo ? JSON.stringify({ tipo: x.tipo, etichetta: String(x.etichetta ?? '').slice(0, 60), ore: Number(x.ore ?? 0) }) : null;
}

function impostazioni(db) {
  const out = {};
  for (const r of db.prepare('SELECT chiave, valore FROM impostazioni').all()) out[r.chiave] = JSON.parse(r.valore);
  return out;
}

function trans(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const GENESI = '0'.repeat(64);

function registra(db, utenteId, azione, dettaglio = {}) {
  const ts = Date.now();
  const det = JSON.stringify(dettaglio);
  const ultimo = db.prepare('SELECT hash FROM registro ORDER BY id DESC LIMIT 1').get();
  const prec = ultimo ? ultimo.hash : GENESI;
  const hash = crypto.createHash('sha256').update(`${prec}|${ts}|${utenteId ?? ''}|${azione}|${det}`).digest('hex');
  db.prepare('INSERT INTO registro(ts, utente_id, azione, dettaglio, hash_prec, hash) VALUES (?,?,?,?,?,?)').run(
    ts, utenteId ?? null, azione, det, prec, hash
  );
}

function verificaRegistro(db) {
  let prec = GENESI;
  for (const r of db.prepare('SELECT * FROM registro ORDER BY id').all()) {
    const atteso = crypto
      .createHash('sha256')
      .update(`${prec}|${r.ts}|${r.utente_id ?? ''}|${r.azione}|${r.dettaglio}`)
      .digest('hex');
    if (r.hash_prec !== prec || r.hash !== atteso) return { ok: false, riga: r.id };
    prec = r.hash;
  }
  return { ok: true };
}

module.exports = { apri, impostazioni, trans, registra, verificaRegistro, statoCella, TIPI_NOTIFICA };
