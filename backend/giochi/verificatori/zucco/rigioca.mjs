// Rigioca una partita di La fuga di Zucco con le stesse regole del browser (regole/sim.js).
// Le regole sono la copia di halloween-2027: 14_Giochi_e_Community/giochi/zucco/src/ (versione e impronte in ORIGINE.json).
//
//   stdin:  {"seme": 2875402211, "input": [[40, 1], [52, 2]], "versione": 6}
//   stdout: {"ok": true, "versione": 6, "punteggio": 15230, "caramelle": 41, "tick": 5784, "finita": true, "vinta": false, "input_coerente": true}
//      o:   {"ok": false, "errore": "versione" | "forma", "versione": 6}
//
// Esce con 0 quando ha un verdetto (anche "ok": false), con un altro codice solo se qualcosa si rompe.
// Lo chiama giochi/verificatori/__init__.py con un timeout e un limite alla dimensione dell'input.

import { IN, VERSIONE, punteggio, rigioca } from "./regole/sim.js";

const MASSIMO_BYTE = 1024 * 1024;
const COMANDI = new Set(Object.values(IN));

const rispondi = (dati) => process.stdout.write(`${JSON.stringify(dati)}\n`);

async function leggiStdin() {
  const pezzi = [];
  let byte = 0;
  for await (const pezzo of process.stdin) {
    byte += pezzo.length;
    if (byte > MASSIMO_BYTE) return null;
    pezzi.push(pezzo);
  }
  return Buffer.concat(pezzi).toString("utf8");
}

function leggiRichiesta(testo) {
  try {
    return JSON.parse(testo);
  } catch {
    return null;
  }
}

const richiesta = leggiRichiesta(await leggiStdin());
const { seme, input, versione } = richiesta ?? {};

if (richiesta === null || typeof richiesta !== "object") {
  rispondi({ ok: false, errore: "forma", versione: VERSIONE });
} else if (versione !== VERSIONE) {
  rispondi({ ok: false, errore: "versione", versione: VERSIONE });
} else if (
  !Number.isSafeInteger(seme) ||
  !Array.isArray(input) ||
  !input.every((v, i) => Array.isArray(v) && v.length === 2 && Number.isSafeInteger(v[0]) && v[0] >= 0 && COMANDI.has(v[1]) && (i === 0 || v[0] >= input[i - 1][0]))
) {
  rispondi({ ok: false, errore: "forma", versione: VERSIONE });
} else {
  const s = rigioca(seme, input);
  // La partita rigiocata registra gli input che ha usato davvero: se non sono tutti, la partita non torna.
  const coerente = s.input.length === input.length && s.input.every((v, i) => v[0] === input[i][0] && v[1] === input[i][1]);
  rispondi({
    ok: true,
    versione: VERSIONE,
    punteggio: punteggio(s),
    caramelle: s.caramelle,
    tick: s.tick,
    finita: s.finita,
    vinta: s.vinta,
    input_coerente: coerente,
  });
}
