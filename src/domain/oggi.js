'use strict';

// la data di oggi come la vede l'ufficio (ora italiana) anche se il server è in un altro fuso
const formato = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });

const oggi = () => formato.format(new Date());

module.exports = { oggi };
