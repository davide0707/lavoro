'use strict';

// lettura e scrittura minima di file .xlsx, senza librerie esterne

const zlib = require('node:zlib');
const { ErroreApp } = require('../errori');
const { trans, registra, impostazioni } = require('../db');
const { richiediAdmin } = require('./assenze');
const { segnaCambioCella } = require('./storico');
const { NOMI_GIORNI } = require('../domain/costanti');
const { testoExcel, daTestoExcel } = require('../domain/incarichi');

const MAX_DECOMPRESSO = 30 * 1024 * 1024;

// zip
// qualunque problema nel file (offset sbagliati, compressione rotta, troppo grosso) diventa un errore chiaro per l'utente
function leggiZip(buf) {
  try {
    return leggiZipInterno(buf);
  } catch (e) {
    if (e instanceof ErroreApp) throw e;
    throw new ErroreApp('FILE_NON_VALIDO', 'Il file non è un .xlsx valido o è troppo grande');
  }
}

function leggiZipInterno(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ErroreApp('FILE_NON_VALIDO', 'Il file non è un .xlsx valido');
  const n = buf.readUInt16LE(eocd + 10);
  if (n > 2000) throw new ErroreApp('FILE_NON_VALIDO', 'Archivio con troppi file');
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let totale = 0;
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new ErroreApp('FILE_NON_VALIDO', 'Archivio danneggiato');
    const metodo = buf.readUInt16LE(p + 10);
    const comp = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + el + cl;
    const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28);
    const dati = buf.subarray(off + 30 + lnl + lel, off + 30 + lnl + lel + comp);
    let out;
    if (metodo === 0) out = dati;
    else if (metodo === 8) out = zlib.inflateRawSync(dati, { maxOutputLength: Math.max(1, MAX_DECOMPRESSO - totale) });
    else throw new ErroreApp('FILE_NON_VALIDO', 'Compressione non supportata');
    totale += out.length;
    if (totale > MAX_DECOMPRESSO) throw new ErroreApp('FILE_NON_VALIDO', 'File troppo grande');
    files.set(nome, out);
  }
  return files;
}

function scriviZip(voci) {
  const locali = [], centrali = [];
  let off = 0;
  for (const [nome, contenuto] of voci) {
    const nomeB = Buffer.from(nome);
    const dati = Buffer.from(contenuto);
    const crc = zlib.crc32(dati);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(dati.length, 18); l.writeUInt32LE(dati.length, 22); l.writeUInt16LE(nomeB.length, 26);
    locali.push(l, nomeB, dati);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(dati.length, 20); c.writeUInt32LE(dati.length, 24);
    c.writeUInt16LE(nomeB.length, 28); c.writeUInt32LE(off, 42);
    centrali.push(c, nomeB);
    off += 30 + nomeB.length + dati.length;
  }
  const cd = Buffer.concat(centrali);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(voci.length, 8); e.writeUInt16LE(voci.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locali, cd, e]);
}

// xml
// un carattere numerico fuori misura (&#99999999;) non deve bloccare la lettura: lo scarto
const carattere = (n) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '');
const decodifica = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_, n) => carattere(parseInt(n, 16)))
    .replace(/&#(\d{1,7});/g, (_, n) => carattere(Number(n))).replace(/&amp;/g, '&');

// i pezzi <tag ...>...</tag> di un XML letti con indexOf: così il tempo cresce in proporzione alla dimensione,
// anche con un file fatto apposta per mandare in crisi le espressioni regolari (tag aperti e mai chiusi)
function* blocchi(xml, tag) {
  const apri = `<${tag}`, chiudi = `</${tag}>`;
  let i = 0;
  while ((i = xml.indexOf(apri, i)) >= 0) {
    const dopo = xml[i + apri.length];
    if (dopo !== ' ' && dopo !== '>' && dopo !== '/' && dopo !== '\t' && dopo !== '\n' && dopo !== '\r') { i += apri.length; continue; } // è un altro tag che comincia allo stesso modo
    const fineApertura = xml.indexOf('>', i);
    if (fineApertura < 0) return;
    const attributi = xml.slice(i + apri.length, fineApertura);
    if (attributi.endsWith('/')) { yield { attributi, interno: '' }; i = fineApertura + 1; continue; }
    const fine = xml.indexOf(chiudi, fineApertura);
    if (fine < 0) return; // se non c'è la chiusura non ce ne saranno altre dopo, mi fermo
    yield { attributi, interno: xml.slice(fineApertura + 1, fine) };
    i = fine + chiudi.length;
  }
}
const testoDi = (xml) => decodifica([...blocchi(xml, 't')].map((t) => t.interno).join(''));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// caratteri di controllo che l'XML non ammette
const pulisci = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function colonnaIndice(lettere) {
  let n = 0;
  for (const ch of lettere) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n; // A = 1
}
function indiceColonna(n) {
  let s = '';
  while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function leggiFogli(buf) {
  const z = leggiZip(buf);
  const testo = (n) => (z.has(n) ? z.get(n).toString('utf8') : null);
  const wb = testo('xl/workbook.xml');
  const rels = testo('xl/_rels/workbook.xml.rels');
  if (!wb || !rels) throw new ErroreApp('FILE_NON_VALIDO', 'Il file non è un .xlsx valido');
  const strCondivise = [];
  const ss = testo('xl/sharedStrings.xml');
  if (ss) {
    for (const s of blocchi(ss, 'si')) strCondivise.push(testoDi(s.interno));
  }
  const target = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const t = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && t) target.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t}`);
  }
  const fogli = {};
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = decodifica(/\bname="([^"]+)"/.exec(m[0])?.[1] ?? '');
    const rid = /\br:id="([^"]+)"/.exec(m[0])?.[1];
    const xml = testo(target.get(rid));
    if (!xml) continue;
    const celle = new Map(); // "B10" -> valore
    for (const c of blocchi(xml, 'c')) {
      // tengo solo le celle vicino all'angolo del foglio, le uniche che servono: così non spreco memoria
      const rif = /\br="([A-Z]{1,3}\d{1,5})"/.exec(c.attributi)?.[1];
      if (!rif || !c.interno) continue;
      const [, lettere, riga] = /^([A-Z]+)(\d+)$/.exec(rif);
      if (Number(riga) > 200 || colonnaIndice(lettere) > 40) continue;
      const tipo = /\bt="([^"]+)"/.exec(c.attributi)?.[1];
      let v;
      if (tipo === 'inlineStr') v = testoDi(c.interno);
      else {
        const raw = blocchi(c.interno, 'v').next().value?.interno;
        if (raw === undefined) continue;
        v = tipo === 's' ? strCondivise[Number(raw)] : tipo === 'str' ? decodifica(raw) : tipo === 'b' ? raw === '1' : Number(raw);
      }
      if (v !== undefined && v !== '') celle.set(rif, v);
    }
    fogli[nome] = celle;
  }
  return fogli;
}

function costruisciXlsx(fogli) {
  const voci = [];
  voci.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${fogli.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`]);
  voci.push(['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>']);
  voci.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${fogli.map((f, i) => `<sheet name="${esc(f.nome.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`]);
  voci.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fogli.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`]);
  fogli.forEach((f, i) => {
    const righe = new Map();
    for (const [rif, v] of f.celle) {
      const m = /^([A-Z]+)(\d+)$/.exec(rif);
      const r = Number(m[2]);
      if (!righe.has(r)) righe.set(r, []);
      righe.get(r).push([colonnaIndice(m[1]), rif, v]);
    }
    const xml = [...righe.keys()].sort((a, b) => a - b).map((r) => {
      const celle = righe.get(r).sort((a, b) => a[0] - b[0]).map(([, rif, v]) =>
        typeof v === 'number'
          ? `<c r="${rif}"><v>${v}</v></c>`
          : `<c r="${rif}" t="inlineStr"><is><t xml:space="preserve">${esc(pulisci(v))}</t></is></c>`).join('');
      return `<row r="${r}">${celle}</row>`;
    }).join('');
    voci.push([`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xml}</sheetData></worksheet>`]);
  });
  return scriviZip(voci);
}

// collegamento tra settimane tipo e database
// colonne: B,C lunedì (mattina, pomeriggio) ... J,K venerdì
const colonnaPer = (giorno, fascia) => indiceColonna(2 + giorno * 2 + (fascia === 'P' ? 1 : 0));
const RIGA_INIZIO = 8;

// codice di accesso proposto da un nome: "Mario Rossi" -> "mrossi" (2-20 caratteri, solo lettere e cifre)
function codiceDaNome(nome) {
  const parti = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean);
  const c = parti.length > 1 ? `${parti[0][0]}${parti.slice(1).join('')}` : (parti[0] ?? 'op');
  return (c.length >= 2 ? c : `${c}op`).slice(0, 20);
}

// file vuoto già nel formato giusto: tre fogli "SETT. TIPO n" con le righe "OPERATORE 1..15" da riempire
function modello(righe = 15) {
  const fogli = [1, 2, 3].map((s) => {
    const celle = new Map();
    celle.set('A1', `ASSEGNAZIONE - SETTIMANA TIPO ${s}`);
    celle.set('A3', 'In ogni cella scrivi l\'incarico: VERDE, VERDE ROSSO, RECEPTION 1, il nome del comune per lo sportello, oppure ALTRO e una parola (per esempio ALTRO Formazione). Le ore di verde di ogni riga vanno nella colonna M.');
    celle.set('A6', 'Nome');
    NOMI_GIORNI.forEach((n, g) => celle.set(`${colonnaPer(g, 'M')}5`, n));
    celle.set('M6', 'Numero Verde - ore/sett (V)');
    for (let i = 0; i < righe; i++) celle.set(`A${RIGA_INIZIO + i}`, `OPERATORE ${i + 1}`);
    return { nome: `SETT. TIPO ${s}`, celle };
  });
  return costruisciXlsx(fogli);
}

function esporta(db) {
  const operatori = db.prepare('SELECT * FROM operatori WHERE attivo = 1 ORDER BY COALESCE(posizione, 999), nome').all();
  const fogli = [];
  for (let s = 1; s <= 3; s++) {
    const celle = new Map();
    celle.set('A1', `ASSEGNAZIONE - SETTIMANA TIPO ${s}`);
    celle.set('A6', 'Nome');
    NOMI_GIORNI.forEach((n, g) => celle.set(`${colonnaPer(g, 'M')}5`, n));
    celle.set('M6', 'Numero Verde - ore/sett (V)');
    celle.set('N6', 'linea rossa (VR) GG');
    const ass = db.prepare('SELECT * FROM assegnazioni WHERE settimana_tipo = ?').all(s);
    operatori.forEach((o, i) => {
      const riga = RIGA_INIZIO + i;
      celle.set(`A${riga}`, o.nome);
      let verde = 0, rosso = 0;
      for (const a of ass.filter((x) => x.operatore_id === o.id)) {
        celle.set(`${colonnaPer(a.giorno, a.fascia)}${riga}`, testoExcel(a.tipo, a.etichetta));
        if (a.tipo === 'VERDE' || a.tipo === 'VERDE ROSSO') verde += a.ore;
        if (a.tipo === 'VERDE ROSSO') rosso += 1;
      }
      celle.set(`M${riga}`, verde);
      celle.set(`N${riga}`, rosso);
    });
    fogli.push({ nome: `SETT. TIPO ${s}`, celle });
  }
  return costruisciXlsx(fogli);
}

// importa le settimane tipo da un .xlsx nel formato "SETT. TIPO n". Le righe "OPERATORE n" le collego agli operatori con posizione n.
// le ore di verde della colonna M le divido tra le celle VERDE / VERDE ROSSO della riga.
function importa(db, sess, buf) {
  richiediAdmin(sess);
  if (!buf || buf.length < 100) throw new ErroreApp('FILE_NON_VALIDO', 'Il file è vuoto o troppo piccolo per essere un Excel (.xlsx): scegli il file giusto, oppure scarica il modello e compilalo');
  const fogli = leggiFogli(buf);
  const operatori = db.prepare('SELECT id, nome, posizione FROM operatori WHERE attivo = 1').all();
  const perPosizione = new Map(operatori.filter((o) => o.posizione).map((o) => [o.posizione, o]));
  const perNome = new Map(operatori.map((o) => [o.nome.trim().toLowerCase(), o]));
  const avvisi = [];
  // gli operatori che nel file ci sono e nel programma no: "OPERATORE n" si crea sempre (la posizione n lo identifica),
  // un nome vero solo se il programma è vuoto (così un refuso nel nome non crea un doppione)
  const partendoDaZero = operatori.length === 0;
  const daCreare = new Map();
  const risolvi = (etichetta) => {
    const mp = /^OPERATORE\s*(\d+)$/i.exec(etichetta);
    if (mp) {
      const n = Number(mp[1]);
      if (perPosizione.has(n)) return perPosizione.get(n);
      if (n < 1 || n > 500) return null;
      if (!daCreare.has(`pos|${n}`)) daCreare.set(`pos|${n}`, { nuovo: true, nome: `Operatore ${n}`, posizione: n, base: `op${n}` });
      return daCreare.get(`pos|${n}`);
    }
    const noto = perNome.get(etichetta.toLowerCase());
    if (noto) return noto;
    if (partendoDaZero && etichetta.length >= 2 && etichetta.length <= 80 && !daCreare.has(`nome|${etichetta.toLowerCase()}`)) {
      daCreare.set(`nome|${etichetta.toLowerCase()}`, { nuovo: true, nome: etichetta, posizione: null, base: codiceDaNome(etichetta) });
    }
    return daCreare.get(`nome|${etichetta.toLowerCase()}`) ?? null;
  };
  const dati = []; // {settimana, giorno, fascia, operatore, tipo, etichetta, ore}

  for (const [nome, celle] of Object.entries(fogli)) {
    const m = /SETT\.?\s*TIPO\s*(\d)/i.exec(nome);
    if (!m || !['1', '2', '3'].includes(m[1])) continue;
    const settimana = Number(m[1]);
    for (let riga = RIGA_INIZIO; riga < RIGA_INIZIO + 60; riga++) {
      const a = celle.get(`A${riga}`);
      if (typeof a !== 'string' || !a.trim()) continue;
      if (/^TOT\b/i.test(a.trim())) continue; // righe dei totali, le salto
      const op = risolvi(a.trim());
      if (!op) { avvisi.push(`${nome}, riga ${riga}: "${a.trim()}" non corrisponde a nessun operatore (salto)`); continue; }
      const righe = [];
      for (let g = 0; g < 5; g++) {
        for (const f of ['M', 'P']) {
          const v = celle.get(`${colonnaPer(g, f)}${riga}`);
          if (v === undefined || String(v).trim() === '') continue;
          righe.push({ settimana, giorno: g, fascia: f, op, ...daTestoExcel(v), ore: 0 });
        }
      }
      const verdi = righe.filter((x) => x.tipo === 'VERDE' || x.tipo === 'VERDE ROSSO');
      const oreRiga = Number(celle.get(`M${riga}`) ?? 0);
      if (verdi.length && Number.isFinite(oreRiga) && oreRiga > 0) {
        // divido in mezze ore e metto l'avanzo sulle prime celle, così il totale della riga resta quello del file (per esempio 4,5 su due celle = 2,5 + 2)
        const mezze = Math.round(oreRiga * 2);
        verdi.forEach((x, i) => { x.ore = (Math.floor(mezze / verdi.length) + (i < mezze % verdi.length ? 1 : 0)) / 2; });
        if (Math.abs(mezze / 2 - oreRiga) > 1e-9) avvisi.push(`${nome}, riga ${riga}: le ore di verde ${oreRiga} non sono a mezze ore, le ho arrotondate a ${mezze / 2}`);
      }
      dati.push(...righe);
    }
  }
  const settimaneTrovate = [...new Set(dati.map((d) => d.settimana))];
  if (!settimaneTrovate.length) {
    const trovati = Object.keys(fogli);
    const fogliGiusti = trovati.filter((n) => /SETT\.?\s*TIPO\s*[123]/i.test(n));
    throw new ErroreApp('FORMATO_NON_RICONOSCIUTO', fogliGiusti.length
      ? 'Ho trovato i fogli «SETT. TIPO» ma nessuna riga corrisponde a un operatore. Nella colonna A, dalla riga 8, servono «OPERATORE 1», «OPERATORE 2»… oppure i nomi degli operatori già inseriti, e in ogni riga almeno un incarico.'
      : `Non trovo i fogli «SETT. TIPO 1», «SETT. TIPO 2», «SETT. TIPO 3»${trovati.length ? ` (nel file ci sono: ${trovati.slice(0, 6).map((n) => `«${n}»`).join(', ')})` : ''}. Il nome di ogni foglio deve cominciare con «SETT. TIPO» e il numero; le persone vanno nella colonna A dalla riga 8 («OPERATORE 1», «OPERATORE 2»…), gli incarichi nelle colonne B-K (lunedì mattina e pomeriggio, e così via). Puoi scaricare un modello già pronto.`);
  }
  if (daCreare.size > 200) throw new ErroreApp('FILE_NON_VALIDO', 'Il file ha troppi operatori nuovi (al massimo 200)');

  return trans(db, () => {
    const imp = impostazioni(db);
    const tot = new Map();
    // prima si creano gli operatori che mancano, poi si può scrivere la griglia.
    // il codice diventa il nome utente: evito anche quelli dei coordinatori, altrimenti quella persona non potrebbe registrarsi
    const codiciUsati = new Set([...db.prepare('SELECT codice FROM operatori').all().map((x) => x.codice), ...db.prepare('SELECT login FROM utenti').all().map((x) => x.login)]);
    const creati = [];
    for (const p of daCreare.values()) {
      let codice = p.base, k = 1;
      while (codiciUsati.has(codice)) codice = `${p.base.slice(0, 17)}${++k}`;
      codiciUsati.add(codice);
      p.id = Number(db.prepare('INSERT INTO operatori(nome, codice, posizione) VALUES (?,?,?)').run(p.nome, codice, p.posizione).lastInsertRowid);
      creati.push(p.nome);
    }
    for (const d of dati) d.operatore = d.op.id;
    // com'era prima dell'importazione, per mostrare le differenze
    const prima = new Map(db.prepare(
      `SELECT settimana_tipo AS settimana, giorno, fascia, operatore_id AS operatore, tipo, etichetta, ore FROM assegnazioni
       WHERE settimana_tipo IN (${settimaneTrovate.map(() => '?').join(',')})`
    ).all(...settimaneTrovate).map((r) => [`${r.settimana}|${r.operatore}|${r.giorno}|${r.fascia}`, r]));
    for (const s of settimaneTrovate) db.prepare('DELETE FROM assegnazioni WHERE settimana_tipo = ?').run(s);
    const ins = db.prepare('INSERT INTO assegnazioni(settimana_tipo,giorno,fascia,operatore_id,tipo,etichetta,ore) VALUES (?,?,?,?,?,?,?)');
    for (const d of dati) {
      ins.run(d.settimana, d.giorno, d.fascia, d.operatore, d.tipo, d.etichetta.slice(0, 60), d.ore);
      if (d.tipo === 'VERDE' || d.tipo === 'VERDE ROSSO') tot.set(`${d.settimana}|${d.operatore}`, (tot.get(`${d.settimana}|${d.operatore}`) ?? 0) + d.ore);
    }
    for (const [k, ore] of tot) if (ore > imp.tetto_ore_verde) avvisi.push(`Settimana ${k.split('|')[0]}: un operatore ha ${ore} ore di verde (tetto ${imp.tetto_ore_verde})`);
    const testo = (x) => (x ? [x.tipo, x.etichetta && x.etichetta !== x.tipo ? x.etichetta : '', x.ore ? `${x.ore}h` : ''].filter(Boolean).join(' ') : '');
    const dopo = new Map(dati.map((d) => [`${d.settimana}|${d.operatore}|${d.giorno}|${d.fascia}`, { ...d, etichetta: d.etichetta.slice(0, 60) }]));
    const differenze = [];
    for (const k of new Set([...prima.keys(), ...dopo.keys()])) {
      const a = prima.get(k), b = dopo.get(k);
      const x = testo(a), y = testo(b);
      if (x === y) continue;
      const rif = b ?? a;
      segnaCambioCella(db, sess.utente_id, 'importazione', { settimana_tipo: rif.settimana, giorno: rif.giorno, fascia: rif.fascia, operatore_id: rif.operatore }, a, b);
      differenze.push({ settimana: rif.settimana, operatore_id: rif.operatore, giorno: rif.giorno, fascia: rif.fascia,
        tipo: !a ? 'aggiunta' : !b ? 'rimossa' : 'modificata', prima: x, dopo: y });
    }
    differenze.sort((p, q) => p.settimana - q.settimana || p.operatore_id - q.operatore_id || p.giorno - q.giorno || (p.fascia < q.fascia ? -1 : 1));
    registra(db, sess.utente_id, 'importazione_excel', { settimane: settimaneTrovate, celle: dati.length, avvisi: avvisi.length, differenze: differenze.length, operatori_creati: creati.length });
    return { settimane: settimaneTrovate, celle: dati.length, avvisi, differenze, operatori_creati: creati };
  });
}

module.exports = { esporta, modello, importa, leggiFogli, costruisciXlsx };
