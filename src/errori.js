'use strict';

class ErroreApp extends Error {
  constructor(codice, messaggio, http = 400, extra = {}) {
    super(messaggio);
    this.codice = codice;
    this.http = http;
    this.extra = extra;
  }
}

module.exports = { ErroreApp };
