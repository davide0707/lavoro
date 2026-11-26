'use strict';

const crypto = require('node:crypto');

// password (scrypt)
// parametri attuali, in linea con quanto consiglia OWASP (64 MiB di memoria). Li scrivo dentro l'hash: così li posso alzare
// in futuro senza invalidare le password già salvate
const SCRYPT = { N: 2 ** 16, r: 8, p: 2 };
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
// formato vecchio, senza parametri nell'hash: "scrypt$sale$hash"
const SCRYPT_VECCHIO = { N: 2 ** 15, r: 8, p: 1 };

// password che rifiuto sempre: banali o legate al sito
const PAROLE_VIETATE = ['password', 'passw0rd', 'qwerty', 'asdfgh', 'zxcvbn', '123456', '654321', 'abcdef', 'letmein', 'welcome', 'iloveyou', 'admin', 'turni', 'ufficio', 'coordinatrice', 'coordinator', 'operatore'];

function validaPassword(pw, { login } = {}) {
  if (typeof pw !== 'string' || pw.length < 12) return 'La password deve avere almeno 12 caratteri';
  if (pw.length > 128) return 'Password troppo lunga (al massimo 128 caratteri)';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'Servono maiuscole, minuscole e numeri';
  if (/(.)\1{3,}/.test(pw)) return 'Evita lo stesso carattere ripetuto più volte di fila';
  const minuscola = pw.toLowerCase();
  if (PAROLE_VIETATE.some((p) => minuscola.includes(p))) return 'Password troppo prevedibile: evita parole comuni o legate al sito';
  if (login && String(login).length >= 3 && minuscola.includes(String(login).toLowerCase())) return 'La password non deve contenere il nome utente';
  return null;
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const { N, r, p } = SCRYPT;
  const h = crypto.scryptSync(pw, salt, 64, { N, r, p, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${h.toString('hex')}`;
}

// legge un hash salvato (vecchio o nuovo formato) e ne ricava parametri, sale e valore
function leggiHash(memorizzato) {
  const parti = String(memorizzato).split('$');
  if (parti[0] !== 'scrypt') return null;
  if (parti.length === 3) return { ...SCRYPT_VECCHIO, saleHex: parti[1], hashHex: parti[2] };
  if (parti.length === 6) {
    const [N, r, p] = parti.slice(1, 4).map(Number);
    // se i parametri sono fuori misura (hash manomesso) non calcolo niente, sennò mi mangiano tempo e memoria
    // N dev'essere una potenza di 2 e la memoria 128*N*r deve stare nel limite
    if (![N, r, p].every(Number.isInteger) || N < 2 ** 14 || N > 2 ** 17 || (N & (N - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 8) return null;
    return { N, r, p, saleHex: parti[4], hashHex: parti[5] };
  }
  return null;
}

function verificaPassword(pw, memorizzato) {
  const x = leggiHash(memorizzato);
  if (!x || !/^[0-9a-f]{16,}$/i.test(x.saleHex) || !/^[0-9a-f]{32,}$/i.test(x.hashHex)) return false;
  try {
    const atteso = Buffer.from(x.hashHex, 'hex');
    const h = crypto.scryptSync(String(pw), Buffer.from(x.saleHex, 'hex'), atteso.length, { N: x.N, r: x.r, p: x.p, maxmem: SCRYPT_MAXMEM });
    return h.length === atteso.length && crypto.timingSafeEqual(h, atteso);
  } catch {
    return false; // parametri che non si possono calcolare: lo tratto come password sbagliata, non come errore
  }
}

// true se l'hash è vecchio o più debole di quello attuale: lo rifaccio al prossimo accesso riuscito
function serveNuovoHash(memorizzato) {
  const x = leggiHash(memorizzato);
  return !x || x.N < SCRYPT.N || x.r < SCRYPT.r || x.p < SCRYPT.p;
}

// hash finto, serve a rispondere nello stesso tempo anche quando l'utente non esiste
const FITTIZIO = hashPassword(crypto.randomBytes(16).toString('hex'));

// token
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const tokenCasuale = (n = 32) => crypto.randomBytes(n).toString('base64url');

// codici d'invito: 16 caratteri leggibili, senza 0/O/1/I
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function codiceInvito() {
  let s = '';
  const b = crypto.randomBytes(16);
  for (let i = 0; i < 16; i++) s += ALFABETO[b[i] % ALFABETO.length];
  return s.replace(/(.{4})(?=.)/g, '$1-');
}
const normalizzaInvito = (c) => String(c).toUpperCase().replace(/[^A-Z0-9]/g, '');

// TOTP (RFC 6238, SHA-1, 6 cifre, 30 s). TODO: il segreto nel database è in chiaro, da cifrare prima di andare online
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const byte of buf) {
    val = (val << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function daBase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32 non valido');
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function nuovoSegretoTotp() { return base32(crypto.randomBytes(20)); }

function codiceTotp(segreto, tempoMs = Date.now()) {
  const passo = Math.floor(tempoMs / 30000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', daBase32(segreto)).update(buf).digest();
  const off = h[h.length - 1] & 15;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 1000000).padStart(6, '0');
}

function verificaTotp(segreto, codice, tempoMs = Date.now()) {
  if (!/^\d{6}$/.test(String(codice))) return false;
  let ok = false;
  for (const delta of [-1, 0, 1]) {
    const atteso = codiceTotp(segreto, tempoMs + delta * 30000);
    if (crypto.timingSafeEqual(Buffer.from(atteso), Buffer.from(String(codice)))) ok = true;
  }
  return ok;
}

function uriTotp(segreto, account, emittente = 'Turni ufficio') {
  return `otpauth://totp/${encodeURIComponent(emittente)}:${encodeURIComponent(account)}?secret=${segreto}&issuer=${encodeURIComponent(emittente)}&digits=6&period=30`;
}

// limite dei tentativi, tenuto in memoria (si azzera se riavvio il server)
class LimitatoreTentativi {
  constructor(max = 10, finestraMs = 15 * 60 * 1000) { this.max = max; this.finestra = finestraMs; this.m = new Map(); }
  controlla(chiave, ora = Date.now()) {
    const v = (this.m.get(chiave) || []).filter((t) => ora - t < this.finestra);
    this.m.set(chiave, v);
    return v.length < this.max;
  }
  // quanto manca prima che si liberi un posto (0 se si può già procedere)
  attesaMs(chiave, ora = Date.now()) {
    const v = (this.m.get(chiave) || []).filter((t) => ora - t < this.finestra);
    return v.length < this.max ? 0 : Math.max(0, v[v.length - this.max] + this.finestra - ora);
  }
  registra(chiave, ora = Date.now()) {
    const v = this.m.get(chiave) || [];
    v.push(ora); this.m.set(chiave, v);
    if (this.m.size > 5000) this.pulisci(ora); // chi inventa tante chiavi diverse non deve riempirmi la memoria
  }
  pulisci(ora = Date.now()) {
    for (const [k, v] of this.m) if (!v.some((t) => ora - t < this.finestra)) this.m.delete(k);
  }
}

// "12 minuti", "40 secondi": per dire quanto aspettare
function attesaInChiaro(ms) {
  if (ms < 90 * 1000) { const s = Math.max(1, Math.ceil(ms / 1000)); return `${s} ${s === 1 ? 'secondo' : 'secondi'}`; }
  const m = Math.ceil(ms / 60000);
  return `${m} minuti`;
}

module.exports = {
  attesaInChiaro, validaPassword, hashPassword, verificaPassword, serveNuovoHash, FITTIZIO,
  sha256, tokenCasuale, codiceInvito, normalizzaInvito,
  nuovoSegretoTotp, codiceTotp, verificaTotp, uriTotp, LimitatoreTentativi,
};
