'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// il sito legge app.js dal disco a ogni richiesta: un errore di scrittura lascerebbe la pagina bianca.
// qui controllo solo che il file si possa leggere come programma, così me ne accorgo subito
const FILE = path.join(__dirname, '..', 'public', 'app.js');
const sorgente = fs.readFileSync(FILE, 'utf8');

test('il programma del browser (app.js) è scritto correttamente', () => {
  assert.doesNotThrow(() => new vm.Script(sorgente, { filename: FILE }));
});

// il pulsante «Ho un codice di invito» non funzionava: passava alla funzione l'evento del clic al posto del codice
test('il codice di invito si legge da un testo, da un link intero o da un messaggio, e non si rompe con altro', () => {
  const inizio = sorgente.indexOf('const estraiInvito = ');
  const fine = sorgente.indexOf('\n};', inizio) + 3;
  const estraiInvito = vm.runInNewContext(`${sorgente.slice(inizio, fine)}\nestraiInvito`);
  assert.equal(estraiInvito('abcd-efgh-ijkl-mnop'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('https://sito.it/?invito=ABCD-EFGH-IJKL-MNOP'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('Ciao Anna,\necco il tuo codice: ABCD-EFGH-IJKL-MNOP\na presto'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('  testo senza codice  '), 'TESTO SENZA CODICE');
  // l'evento di un clic, un numero o niente non devono dare errore
  for (const strano of [{ type: 'click' }, 5, null, undefined, ['a']]) assert.equal(estraiInvito(strano), '');
});

test('il pulsante «Ho un codice di invito» apre la registrazione senza passarle l\'evento del clic', () => {
  const riga = sorgente.split('\n').find((r) => r.includes("'Ho un codice di invito'"));
  assert.ok(riga, 'il pulsante non c\'è più');
  assert.match(riga, /onclick: \(\) => schermataRegistrazione\(\)/);
});
