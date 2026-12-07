'use strict';
// la coordinatrice parte da zero, senza Excel: operatori e incarichi messi a mano devono funzionare in tutto il programma
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri, verificaRegistro, impostazioni } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const X = require('../src/servizi/excel');
const RI = require('../src/servizi/riepilogo');
const CF = require('../src/servizi/configurazione');
const { motivoChiusura } = require('../src/servizi/calendario');
const { etichettaCella, testoExcel, daTestoExcel } = require('../src/domain/incarichi');
const { settimanaTipo, aggiungiGiorni, lunediDi } = require('../src/domain/ciclo');
const { oggi } = require('../src/domain/oggi');
const { LimitatoreTentativi, codiceTotp } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };

function casuale(seme) {
  let a = seme >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// programma appena installato: c'è solo la coordinatrice, nessun operatore, nessun incarico
function nuovo() {
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi();
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const mfa = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(mfa.segreto), lim, '1.1.1.1');
  return { db, adminId, lim, admin: A.sessione(db, l.token) };
}
const celle = (db, s) => db.prepare('SELECT g.settimana_tipo s, g.giorno g, g.fascia f, o.nome, g.tipo t, g.etichetta e, g.ore FROM assegnazioni g JOIN operatori o ON o.id = g.operatore_id WHERE (? IS NULL OR g.settimana_tipo = ?) ORDER BY 1,2,3,4').all(s ?? null, s ?? null).map((x) => ({ ...x }));

test('le scritte delle celle si rileggono dall\'Excel come lo stesso tipo, anche quelle scritte a mano', () => {
  const scritte = ['', 'Numero verde', 'verde', 'VERDE ROSSO', 'Reception', 'reception 2', 'RECEPTION', 'Sala 2', 'Altro', 'altro x', 'Formazione', 'X', 'xxx',
    'Codroipo', 'Sant\'Anna', '  spazi   in   mezzo ', 'A & B', 'Più "alto"', '<x>', 'x'.repeat(80), 'ALTROVE', 'Verdone', 'XX Y', 'a'.repeat(80), 'Sportello', '12'];
  let sportelliRifiutati = 0;
  for (const tipo of ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO']) {
    for (const s of scritte) {
      const r = etichettaCella(tipo, s);
      if (r.errore) { assert.equal(tipo, 'SPORTELLO', `solo gli sportelli hanno nomi riservati («${s}»)`); sportelliRifiutati++; continue; }
      const letto = daTestoExcel(testoExcel(tipo, r.etichetta));
      assert.equal(letto.tipo, tipo, `${tipo} «${s}» torna come ${letto.tipo}`);
      assert.equal(letto.etichetta, r.etichetta, `${tipo} «${s}»: la scritta cambia`);
      assert.ok(r.etichetta.length >= 1 && r.etichetta.length <= 60);
    }
  }
  assert.ok(sportelliRifiutati >= 8, `${sportelliRifiutati}`);
});

test('salvando una cella la scritta si adatta al tipo, e uno sportello non può chiamarsi come un altro tipo', () => {
  const { db, admin } = nuovo();
  const [a, b, c, d] = ['Mario Rossi', 'Anna Bianchi', 'Luca Verdi', 'Giulia Neri'].map((nome, i) => P.creaOperatore(db, admin, { nome, codice: `op${i + 1}` }).id);
  const metti = (o, g, tipo, etichetta, ore = 0) => P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: o, tipo, etichetta, ore });
  metti(a, 0, 'VERDE', 'Numero verde', 2);
  metti(b, 0, 'RECEPTION', 'Sala 2');
  metti(c, 0, 'ALTRO', 'Formazione');
  metti(d, 0, 'SPORTELLO', '');
  // in ordine di nome: Anna, Giulia, Luca, Mario
  assert.deepEqual(celle(db, 1).map((x) => [x.t, x.e]), [['RECEPTION', 'RECEPTION Sala 2'], ['SPORTELLO', 'SPORTELLO'], ['ALTRO', 'Formazione'], ['VERDE', 'VERDE']]);
  for (const nome of ['verde', 'Verde rosso', 'Reception', 'altro', 'Altro bla', 'XX']) {
    const e = errore(() => metti(a, 1, 'SPORTELLO', nome));
    assert.equal(e?.codice, 'DATI_NON_VALIDI', `«${nome}» doveva essere rifiutato`);
    assert.match(e.message, /Codroipo/);
  }
  assert.equal(celle(db, 1).length, 4, 'gli sportelli rifiutati non hanno lasciato niente');
  metti(a, 1, 'SPORTELLO', 'Codroipo');
  assert.equal(celle(db, 1).length, 5);
});

test('una griglia compilata a mano si esporta in Excel e si reimporta senza cambiare un solo incarico', () => {
  const diciture = ['', 'Numero verde', 'Reception', 'Sala 2', 'Formazione', 'Archivio', 'Codroipo', 'Sant\'Anna', 'A & B', 'Più "alto"', '<x>', 'Altro', 'verde'];
  for (let seme = 1; seme <= 30; seme++) {
    const rnd = casuale(seme);
    const { db, admin } = nuovo();
    const ops = Array.from({ length: 6 }, (_, i) => P.creaOperatore(db, admin, { nome: `Persona ${i + 1}`, codice: `p${i + 1}` }).id);
    for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) for (const o of ops) {
      if (rnd() > 0.35) continue;
      const tipo = ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO'][Math.floor(rnd() * 5)];
      const dic = diciture[Math.floor(rnd() * diciture.length)];
      const e = errore(() => P.impostaCella(db, admin, { settimana_tipo: s, giorno: g, fascia: f, operatore_id: o, tipo, etichetta: dic, ore: tipo.startsWith('VERDE') ? Math.ceil(rnd() * 4) / 2 : 0, forza_tetto: true }));
      // l'unico rifiuto ammesso è un nome di sportello riservato
      assert.ok(!e || (tipo === 'SPORTELLO' && e.codice === 'DATI_NON_VALIDI'), `seme ${seme}: ${e?.message}`);
    }
    const senzaOre = (l) => l.map(({ ore, ...x }) => x);
    const prima = celle(db);
    const oreRiga = () => db.prepare("SELECT settimana_tipo s, operatore_id o, SUM(ore) t FROM assegnazioni WHERE tipo IN ('VERDE','VERDE ROSSO') GROUP BY 1, 2 ORDER BY 1, 2").all().map((x) => ({ ...x }));
    const oreAttese = oreRiga();
    const file = X.esporta(db);
    db.prepare('DELETE FROM assegnazioni').run();
    X.importa(db, admin, file);
    assert.deepEqual(senzaOre(celle(db)), senzaOre(prima), `seme ${seme}: tipo o scritta cambiati`);
    assert.deepEqual(oreRiga(), oreAttese, `seme ${seme}: il totale di ore di verde di una riga è cambiato`);
  }
});

test('da zero senza Excel: operatori e incarichi a mano arrivano fino ad assenze, sostituzioni, riepilogo, rotazione e salvataggio', () => {
  const { db, admin, adminId, lim } = nuovo();

  // programma vuoto: niente si rompe
  assert.deepEqual(P.elencoOperatori(db, admin), []);
  assert.deepEqual(P.griglia(db, admin, 1), []);
  const vuoti = P.controlliGriglia(db, admin);
  assert.equal(vuoti.settimane.length, 3);
  assert.deepEqual(RI.riepilogoMensile(db, admin, oggi().slice(0, 7)).operatori, []);
  assert.equal(P.proponiRotazione(db, admin, 0).cambi.length, 0, 'senza operatori la rotazione non propone niente');

  // operatori: alcuni con la posizione, altri senza (come quando si aggiungono a mano)
  const nomi = ['Mario Rossi', 'Anna Bianchi', 'Luca Verdi', 'Giulia Neri', 'Paolo Gialli', 'Sara Blu'];
  const codici = ['mrossi', 'abianchi', 'lverdi', 'gneri', 'pgialli', 'sblu'];
  const id = Object.fromEntries(nomi.map((n, i) => [n, P.creaOperatore(db, admin, { nome: n, codice: codici[i], ...(i % 2 ? { posizione: i + 1 } : {}) }).id]));
  assert.deepEqual(P.elencoOperatori(db, admin).map((o) => o.nome).sort(), [...nomi].sort());

  // la griglia della settimana tipo 1, cella per cella
  const metti = (nome, g, f, tipo, etichetta, ore = 0) => P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: f, operatore_id: id[nome], tipo, etichetta, ore });
  metti('Mario Rossi', 0, 'M', 'RECEPTION', '');
  metti('Anna Bianchi', 0, 'M', 'VERDE', 'Numero verde', 1.5);
  metti('Anna Bianchi', 0, 'P', 'VERDE ROSSO', '', 1.5);
  metti('Luca Verdi', 1, 'P', 'SPORTELLO', 'Codroipo');
  metti('Giulia Neri', 2, 'M', 'ALTRO', 'Formazione');
  metti('Sara Blu', 0, 'M', 'ALTRO', 'Archivio');
  metti('Paolo Gialli', 1, 'M', 'VERDE', '', 1.5);
  assert.equal(P.griglia(db, admin, 1).length, 7);
  assert.equal(P.griglia(db, admin, 2).length, 0, 'le altre settimane tipo sono separate');

  // gli obiettivi di partenza sono per 15 persone: per un ufficio piccolo si cambiano e i controlli tornano a posto
  assert.ok(P.controlliGriglia(db, admin).avvisi.some((a) => a.startsWith('Settimana 1:')));
  P.aggiornaImpostazioni(db, admin, { ore_verde_settimanali: 4.5, rosso_settimanali: 1, reception_settimanali: 1 });
  const sett1 = P.controlliGriglia(db, admin).settimane.find((x) => x.settimana === 1);
  assert.deepEqual([sett1.verde, sett1.rosso, sett1.reception], [4.5, 1, 1]);
  assert.equal(P.controlliGriglia(db, admin).avvisi.filter((a) => a.startsWith('Settimana 1:')).length, 0);

  // chi ha l'accesso: Anna e Sara si registrano
  const sessione = (nome) => {
    A.registraOperatore(db, A.creaInvito(db, adminId, id[nome]), PW);
    return A.sessione(db, A.login(db, { login: codici[nomi.indexOf(nome)], password: PW }, lim, `ip-${nome}`).token);
  };
  const anna = sessione('Anna Bianchi');
  sessione('Sara Blu');

  // un lunedì futuro in cui l'ufficio è aperto e cade la settimana tipo 1
  const imp = impostazioni(db);
  let lun = lunediDi(oggi());
  while (settimanaTipo(lun, imp.ancora_ciclo) !== 1 || lun <= oggi() || motivoChiusura(db, lun)) lun = aggiungiGiorni(lun, 7);
  const mieiPrima = P.mieiIncarichi(db, anna, lun).giorni[0];
  assert.deepEqual(mieiPrima.incarichi.map((x) => [x.fascia, x.tipo, x.ore]), [['M', 'VERDE', 1.5], ['P', 'VERDE ROSSO', 1.5]], 'Anna vede nella sua pagina quello che ha messo la coordinatrice');

  // Anna chiede un giorno di ferie, la coordinatrice approva, il programma propone chi la sostituisce
  const richiesta = AS.segnaAssenzaOperatore(db, anna, { data: lun, tipo: 'GIORNO', motivo: 'Ferie' });
  assert.equal(richiesta.esito, 'in_attesa');
  assert.equal(P.proposteGiorno(db, admin, lun).voci.length, 0, 'una richiesta non ancora approvata non lascia incarichi da coprire');
  assert.equal(AS.decidiRichiesta(db, admin, richiesta.id, true, '').stato, 'approvata');
  const prop = P.proposteGiorno(db, admin, lun);
  assert.deepEqual(prop.voci.map((v) => [v.fascia, v.tipo]), [['M', 'VERDE'], ['P', 'VERDE ROSSO']]);
  const verde = prop.voci[0].verde.entro_tetto.assegnazioni;
  assert.ok(verde.length >= 1 && verde.every((x) => x.operatore_id !== id['Anna Bianchi']), 'le ore di verde vanno ai presenti');
  assert.equal(verde.reduce((t, x) => t + x.ore, 0), 1.5, 'tutte le ore di verde sono coperte');
  assert.ok(prop.voci[1].candidato && prop.voci[1].candidato.operatore_id !== id['Anna Bianchi'], 'la linea rossa ha un candidato');
  P.decidiProposta(db, admin, prop.proposta_id, { azione: 'accetta' });
  const sostituzioni = db.prepare('SELECT * FROM sostituzioni WHERE data = ?').all(lun);
  assert.ok(sostituzioni.length >= 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifiche WHERE tipo = 'sostituzione_assegnata'").get().n, sostituzioni.length, 'ogni sostituto riceve il suo avviso');

  // riepilogo del mese con i numeri giusti
  const r = RI.riepilogoMensile(db, admin, lun.slice(0, 7));
  assert.equal(r.operatori.find((o) => o.nome === 'Anna Bianchi').assenza_giorni, 1);
  const delMese = db.prepare('SELECT * FROM sostituzioni WHERE data BETWEEN ? AND ?').all(`${lun.slice(0, 7)}-01`, `${lun.slice(0, 7)}-31`);
  assert.equal(r.totali.sostituzioni, delMese.length);
  assert.equal(r.totali.verde_extra, delMese.filter((s) => s.tipo === 'VERDE').reduce((t, s) => t + s.ore, 0));

  // la rotazione parte da una griglia fatta a mano e si applica
  const rot = P.proponiRotazione(db, admin, 0);
  assert.equal(P.decidiRotazione(db, admin, rot.proposta_id, { azione: 'accetta' }).stato, 'accettata');
  const visti = new Set();
  for (const c of db.prepare('SELECT * FROM assegnazioni').all()) {
    const k = `${c.operatore_id}|${c.settimana_tipo}|${c.giorno}|${c.fascia}`;
    assert.ok(!visti.has(k)); visti.add(k);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 7, 'la rotazione non perde né aggiunge incarichi');

  // salvare la configurazione e rimetterla su un programma nuovo dà la stessa griglia
  const file = CF.salvaConfigurazione(db, admin);
  const altro = nuovo();
  CF.ripristina(altro.db, altro.admin, { file, conferma: CF.FRASE_RIPRISTINA });
  assert.deepEqual(celle(altro.db), celle(db));
  assert.deepEqual(P.elencoOperatori(altro.db, altro.admin).map((o) => o.nome).sort(), [...nomi].sort());

  // e l'Excel esportato si importa su un programma nuovo: gli operatori si creano dai nomi e gli incarichi tornano
  const terzo = nuovo();
  const esito = X.importa(terzo.db, terzo.admin, X.esporta(db));
  assert.equal(esito.operatori_creati.length, 6);
  const senzaOre = (l) => l.map(({ ore, ...x }) => x);
  assert.deepEqual(senzaOre(celle(terzo.db)), senzaOre(celle(db)));

  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('le persone sono in ordine alfabetico, qualunque sia la posizione nell\'Excel', () => {
  const { db, admin } = nuovo();
  for (const [nome, posizione] of [['Zeno Bianchi', 1], ['anna Rossi', 3], ['Marco Verdi', 2], ['Bruno Neri', undefined]]) {
    P.creaOperatore(db, admin, { nome, codice: nome.split(' ')[0].toLowerCase(), posizione });
  }
  const atteso = ['anna Rossi', 'Bruno Neri', 'Marco Verdi', 'Zeno Bianchi'];
  assert.deepEqual(P.elencoOperatori(db, admin).map((o) => o.nome), atteso);
  assert.deepEqual(P.riepilogoConteggi(db, admin, 0).map((o) => o.nome), atteso);
});
