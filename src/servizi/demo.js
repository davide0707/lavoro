'use strict';

const { registra } = require('../db');
const { ErroreApp } = require('../errori');
const { lunediDi } = require('../domain/ciclo');
const { oggi } = require('../domain/oggi');

// persone inventate, servono solo per fare dimostrazioni: i nomi veri del personale non vanno mai nel repository
const NOMI = ['Anna Bianchi', 'Marco Ferrari', 'Giulia Romano', 'Luca Colombo', 'Sara Ricci', 'Paolo Marino', 'Elena Greco', 'Davide Bruno',
  'Chiara Gallo', 'Andrea Conti', 'Martina De Luca', 'Stefano Mancini', 'Valentina Costa', 'Fabio Giordano', 'Laura Rinaldi'];
const SPORTELLI = ['Sportello Nord', 'Sportello Sud', 'Sportello Est'];

// 15 operatori e tre settimane tipo che rispettano gli obiettivi di default: 36 ore di verde (12 persone da 3 ore),
// 5 linee rosse, 5 reception, nessuno sopra il tetto. Ogni settimana cambiano le persone, come farebbe la rotazione.
function creaDatiDemo(db, utenteId = null) {
  if (db.prepare('SELECT 1 FROM operatori LIMIT 1').get()) throw new ErroreApp('DATABASE_NON_VUOTO', 'Il database ha già degli operatori: i dati di prova si creano solo su un database vuoto', 409);
  const codici = new Set();
  const ops = NOMI.map((nome, i) => {
    const [n, ...cogn] = nome.toLowerCase().split(' ');
    let codice = `${n[0]}${cogn.join('')}`.replace(/[^a-z0-9]/g, '');
    while (codici.has(codice)) codice += 'x';
    codici.add(codice);
    return Number(db.prepare('INSERT INTO operatori(nome, codice, posizione) VALUES (?,?,?)').run(nome, codice, i + 1).lastInsertRowid);
  });
  const occupato = new Set();
  const metti = (s, giorno, fascia, i, tipo, etichetta, ore) => {
    const k = `${s}|${giorno}|${fascia}|${i}`;
    if (occupato.has(k)) return;
    occupato.add(k);
    db.prepare('INSERT INTO assegnazioni(settimana_tipo, giorno, fascia, operatore_id, tipo, etichetta, ore) VALUES (?,?,?,?,?,?,?)').run(s, giorno, fascia, ops[i], tipo, etichetta, ore);
  };
  let celle = 0;
  for (let s = 1; s <= 3; s++) {
    const base = ((s - 1) * 5) % ops.length;
    const p = (k) => (base + k) % ops.length;
    // una linea rossa per giorno (con 3 ore di verde) e 7 persone solo al verde: 12 persone x 3 ore = 36
    for (let g = 0; g < 5; g++) { metti(s, g, 'M', p(g), 'VERDE ROSSO', 'VERDE ROSSO', 3); celle++; }
    for (let k = 0; k < 7; k++) { metti(s, k % 5, 'M', p(5 + k), 'VERDE', 'VERDE', 3); celle++; }
    // una reception al giorno, il pomeriggio
    for (let g = 0; g < 5; g++) { metti(s, g, 'P', p(12 + g), 'RECEPTION', 'RECEPTION 1', 0); celle++; }
    // gli sportelli li fanno le tre persone che non sono al verde
    for (let k = 0; k < 3; k++) for (let g = k; g < 5; g += 2) { metti(s, g, 'M', p(12 + k), 'SPORTELLO', SPORTELLI[k], 0); celle++; }
  }
  db.prepare("UPDATE impostazioni SET valore = ? WHERE chiave = 'ancora_ciclo'").run(JSON.stringify(lunediDi(oggi())));
  registra(db, utenteId, 'dati_demo_creati', { operatori: ops.length, celle });
  return { operatori: ops.length, celle };
}

module.exports = { creaDatiDemo };
