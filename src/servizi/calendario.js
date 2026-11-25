'use strict';

const { nomeFestivo } = require('../domain/festivi');

// giorni in cui l'ufficio è chiuso: le feste nazionali (le calcolo) più le chiusure che aggiunge la coordinatrice
// (ponti, feste del paese). In quei giorni non ci sono incarichi, né scoperti, né assenze da chiedere.
function motivoChiusura(db, data) {
  const mio = db.prepare('SELECT motivo FROM chiusure WHERE data = ?').get(data);
  return mio?.motivo ?? nomeFestivo(data);
}

module.exports = { motivoChiusura };
