'use strict';

// Nel file Excel il tipo di incarico si riconosce dal testo della cella, quindi la scritta che salvo in griglia deve
// potersi rileggere come lo stesso tipo: se no, esportare e reimportare cambia i dati senza dirlo a nessuno.
//   VERDE / VERDE ROSSO  -> il testo è sempre quello (le ore stanno nella colonna M)
//   RECEPTION...         -> comincia con RECEPTION (per esempio "RECEPTION 2")
//   ALTRO ...            -> comincia con ALTRO, oppure è fatto solo di X
//   qualsiasi altro testo -> sportello, e il testo è il nome (per esempio "Codroipo")

const MAX = 60;
const spazi = (t) => String(t ?? '').trim().replace(/\s+/g, ' ');
const maiuscolo = (t) => spazi(t).toUpperCase();
const cominciaCon = (u, parola) => u === parola || u.startsWith(`${parola} `);

// parole che nel file hanno già un significato: un nome di sportello non può essere uno di questi
const riservato = (u) => u === 'VERDE' || u === 'VERDE ROSSO' || u.startsWith('RECEPTION') || cominciaCon(u, 'ALTRO') || /^X+$/.test(u);

// la scritta da salvare in griglia per un incarico; se il nome dello sportello non va bene dice perché
function etichettaCella(tipo, scritta) {
  const t = spazi(scritta).slice(0, MAX);
  const u = maiuscolo(t);
  if (tipo === 'VERDE' || tipo === 'VERDE ROSSO') return { etichetta: tipo };
  if (tipo === 'RECEPTION') return { etichetta: !t || u === 'RECEPTION' ? 'RECEPTION' : u.startsWith('RECEPTION') ? t : `RECEPTION ${t}`.slice(0, MAX) };
  if (tipo === 'ALTRO') return { etichetta: !t || u === 'ALTRO' ? 'ALTRO' : t };
  if (!t) return { etichetta: 'SPORTELLO' };
  if (riservato(u)) return { errore: `«${t}» è una parola che nell'Excel indica un altro tipo di incarico: per lo sportello scrivi il nome del comune o del servizio, per esempio Codroipo` };
  return { etichetta: t };
}

// come si scrive la cella nel file Excel
function testoExcel(tipo, etichetta) {
  const e = spazi(etichetta);
  const u = maiuscolo(e);
  if (tipo === 'VERDE' || tipo === 'VERDE ROSSO') return tipo;
  if (tipo === 'RECEPTION') return u.startsWith('RECEPTION') ? e : `RECEPTION${e ? ` ${e}` : ''}`;
  if (tipo === 'ALTRO') return !e || u === 'ALTRO' ? 'ALTRO' : /^X+$/.test(u) ? e : `ALTRO ${e}`;
  return e || 'SPORTELLO';
}

// come si rilegge una cella del file Excel
function daTestoExcel(testo) {
  const t = spazi(testo);
  const u = maiuscolo(t);
  if (u === 'VERDE') return { tipo: 'VERDE', etichetta: 'VERDE' };
  if (u === 'VERDE ROSSO') return { tipo: 'VERDE ROSSO', etichetta: 'VERDE ROSSO' };
  if (u.startsWith('RECEPTION')) return { tipo: 'RECEPTION', etichetta: t.slice(0, MAX) };
  if (/^X+$/.test(u)) return { tipo: 'ALTRO', etichetta: t.slice(0, MAX) };
  if (cominciaCon(u, 'ALTRO')) return { tipo: 'ALTRO', etichetta: t.slice(5).trim().slice(0, MAX) || 'ALTRO' };
  return { tipo: 'SPORTELLO', etichetta: t.slice(0, MAX) };
}

module.exports = { etichettaCella, testoExcel, daTestoExcel };
