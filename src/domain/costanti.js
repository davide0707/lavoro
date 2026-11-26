'use strict';

// fasce: mattina 9:00-13:00, pomeriggio 14:30-16:30
const FASCE = Object.freeze(['M', 'P']);
const GIORNI = Object.freeze([0, 1, 2, 3, 4]); // lunedì-venerdì
const NOMI_GIORNI = Object.freeze(['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì']);
const SETTIMANE_CICLO = 3;

const TIPI_INCARICO = Object.freeze({
  VERDE: 'VERDE',
  VERDE_ROSSO: 'VERDE ROSSO',
  RECEPTION: 'RECEPTION',
  SPORTELLO: 'SPORTELLO',
  ALTRO: 'ALTRO',
});

// coordinatori relativi attivi insieme (l'assoluto è sempre uno solo). Si può alzare: il resto del programma ne tiene conto
const MAX_COORDINATORI_RELATIVI = 1;

const TIPI_ASSENZA = Object.freeze(['GIORNO', 'M', 'P']);
const STATI_ASSENZA = Object.freeze(['approvata', 'in_attesa_admin', 'rifiutata']);

const IMPOSTAZIONI_DEFAULT = Object.freeze({
  massimale_assenti: 3, // massimo di assenti insieme per fascia
  tetto_ore_verde: 3, // massimo di ore di verde a testa in una settimana
  ore_minime_verde: 1.5, // quando le ore di un assente si dividono, nessun pezzo è più piccolo di così
  ore_verde_settimanali: 36,
  rosso_settimanali: 5,
  reception_settimanali: 5,
  ancora_ciclo: '2026-09-14', // lunedì da cui parte la settimana tipo 1
});

module.exports = {
  FASCE,
  GIORNI,
  NOMI_GIORNI,
  SETTIMANE_CICLO,
  TIPI_INCARICO,
  TIPI_ASSENZA,
  STATI_ASSENZA,
  MAX_COORDINATORI_RELATIVI,
  IMPOSTAZIONI_DEFAULT,
};
