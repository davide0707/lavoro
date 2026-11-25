'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { apri, verificaRegistro, registra } = require('./db');
const A = require('./servizi/accesso');
const S = require('./sicurezza');
const { creaDatiDemo } = require('./servizi/demo');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'turni.sqlite');
const comando = process.argv[2];

function creaAdmin() {
  // la password la leggo dall'ambiente: dalla riga di comando resterebbe nella cronologia
  const login = process.env.ADMIN_LOGIN;
  const password = process.env.ADMIN_PASSWORD;
  if (!login || !password) {
    console.error('Imposta ADMIN_LOGIN e ADMIN_PASSWORD nell\'ambiente, poi rilancia il comando.');
    process.exit(1);
  }
  const db = apri(DB_PATH);
  A.creaAdmin(db, login, password);
  console.log(`Amministratore "${login.toLowerCase()}" creato. Al primo accesso verrà richiesta la configurazione della verifica a due passaggi.`);
}

// serve quando la coordinatrice dimentica la password. Vale la stessa regola delle altre e chiude le sue sessioni
function reimpostaPassword() {
  const login = process.env.ADMIN_LOGIN;
  const password = process.env.ADMIN_PASSWORD;
  if (!login || !password) {
    console.error('Imposta ADMIN_LOGIN e ADMIN_PASSWORD (la nuova password) nell\'ambiente, poi rilancia il comando.');
    process.exit(1);
  }
  const db = apri(DB_PATH);
  const u = db.prepare("SELECT id FROM utenti WHERE login = ? AND ruolo = 'admin'").get(login.toLowerCase());
  const err = S.validaPassword(password, { login });
  if (!u || err) { console.error(!u ? 'Amministratore non trovato.' : err); process.exit(1); }
  db.prepare('UPDATE utenti SET pw_hash = ?, tentativi_falliti = 0, bloccato_fino = 0 WHERE id = ?').run(S.hashPassword(password), u.id);
  db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(u.id);
  registra(db, u.id, 'password_reimpostata_admin', { login: login.toLowerCase() });
  console.log(`Password di "${login.toLowerCase()}" cambiata; le sessioni aperte sono state chiuse.`);
}

// nomi inventati per provare, quelli veri del personale non vanno su github
function seed() {
  const db = apri(DB_PATH);
  const ins = db.prepare('INSERT OR IGNORE INTO operatori(nome, codice, posizione) VALUES (?,?,?)');
  for (let i = 1; i <= 15; i++) ins.run(`Operatore ${i}`, `op${i}`, i);
  console.log('Creati 15 operatori di prova (op1..op15).');
}

// dati di prova coerenti per le dimostrazioni. Di proposito NON usa il database vero: scrive in data/demo.sqlite
// (o in DB_PATH, se lo imposti) e si rifiuta di lavorare su un database che ha già degli operatori
function datiDemo() {
  const file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'demo.sqlite');
  const db = apri(file);
  try {
    const r = creaDatiDemo(db);
    console.log(`Creati ${r.operatori} operatori e ${r.celle} incarichi di prova in ${file}.`);
    console.log("Per usarli: crea un'amministratrice con crea-admin e avvia il sito con lo stesso DB_PATH, per esempio:");
    console.log(`  DB_PATH="${file}" ADMIN_LOGIN=demo ADMIN_PASSWORD=... npm run crea-admin`);
    console.log(`  DB_PATH="${file}" PORT=3100 INSECURE_LOCAL=1 npm start`);
  } catch (e) { console.error(e.message); process.exit(1); }
}

function backup() {
  const dest = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backup');
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  const db = apri(DB_PATH);
  const file = path.join(dest, `turni-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  fs.chmodSync(file, 0o600);
  console.log(`Backup creato: ${file}`);
}

function verifica() {
  const r = verificaRegistro(apri(DB_PATH));
  if (r.ok) console.log('Registro modifiche integro.');
  else { console.error(`Registro manomesso o corrotto alla riga ${r.riga}.`); process.exit(2); }
}

const comandi = { 'crea-admin': creaAdmin, 'reimposta-password': reimpostaPassword, seed, 'dati-demo': datiDemo, backup, 'verifica-registro': verifica };
if (!comandi[comando]) {
  console.error(`Uso: node src/cli.js <${Object.keys(comandi).join('|')}>`);
  process.exit(1);
}
comandi[comando]();
