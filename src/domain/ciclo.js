'use strict';

const { SETTIMANE_CICLO } = require('./costanti');

const MS_GIORNO = 24 * 60 * 60 * 1000;

function parseData(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new RangeError(`data non valida: ${iso}`);
  }
  const [a, m, g] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1, g));
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== g) {
    throw new RangeError(`data non valida: ${iso}`);
  }
  return d;
}

function formatData(d) {
  return d.toISOString().slice(0, 10);
}

// 0 = lunedì ... 6 = domenica
function giornoSettimana(iso) {
  return (parseData(iso).getUTCDay() + 6) % 7;
}

function lunediDi(iso) {
  const d = parseData(iso);
  d.setUTCDate(d.getUTCDate() - giornoSettimana(iso));
  return formatData(d);
}

function aggiungiGiorni(iso, n) {
  const d = parseData(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return formatData(d);
}

// settimane passate dall'ancora (negative se la data è prima)
function settimaneDallAncora(iso, ancora) {
  const diff = (parseData(lunediDi(iso)) - parseData(lunediDi(ancora))) / MS_GIORNO;
  return diff / 7;
}

// settimana tipo da 1 a 3; dopo la 3 si riparte dalla 1
function settimanaTipo(iso, ancora) {
  const n = settimaneDallAncora(iso, ancora);
  return (((n % SETTIMANE_CICLO) + SETTIMANE_CICLO) % SETTIMANE_CICLO) + 1;
}

// numero del ciclo, 0 è il primo e parte dall'ancora
function numeroCiclo(iso, ancora) {
  return Math.floor(settimaneDallAncora(iso, ancora) / SETTIMANE_CICLO);
}

module.exports = {
  parseData,
  formatData,
  giornoSettimana,
  lunediDi,
  aggiungiGiorni,
  settimanaTipo,
  numeroCiclo,
};
