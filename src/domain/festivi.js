'use strict';

const { aggiungiGiorni } = require('./ciclo');

// data della Pasqua (algoritmo di Gauss per il calendario gregoriano), mi serve per il lunedì dell'Angelo
function pasqua(anno) {
  const a = anno % 19, b = Math.floor(anno / 100), c = anno % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anno}-${String(mese).padStart(2, '0')}-${String(giorno).padStart(2, '0')}`;
}

// feste nazionali a data fissa (mese-giorno); le feste del paese o del patrono si aggiungono a mano come chiusure
const FISSE = [['01-01', 'Capodanno'], ['01-06', 'Epifania'], ['04-25', 'Festa della Liberazione'], ['05-01', 'Festa del lavoro'], ['06-02', 'Festa della Repubblica'],
  ['08-15', 'Ferragosto'], ['11-01', 'Ognissanti'], ['12-08', 'Immacolata Concezione'], ['12-25', 'Natale'], ['12-26', 'Santo Stefano']];

function festiviNazionali(anno) {
  const m = new Map(FISSE.map(([md, nome]) => [`${anno}-${md}`, nome]));
  const p = pasqua(anno);
  m.set(p, 'Pasqua');
  m.set(aggiungiGiorni(p, 1), 'Lunedì dell\'Angelo (Pasquetta)');
  return m;
}

// nome della festa nazionale di quel giorno, oppure null
function nomeFestivo(data) {
  return festiviNazionali(Number(String(data).slice(0, 4))).get(data) ?? null;
}

module.exports = { pasqua, festiviNazionali, nomeFestivo };
