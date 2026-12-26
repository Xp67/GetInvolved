// Gioca una partita vera di Zucco con le regole copiate nel backend e ne stampa il risultato,
// come lo manderebbe il browser (risultato(s) di sim.js). Lo usano i test di giochi/tests/test_zucco.py.
//
//   node giochi/tests/js/partita_zucco.mjs <seme> [<ogni quanti tick salta, 0 = mai>]

import { IN, creaPartita, passo, risultato } from "../../verificatori/zucco/regole/sim.js";

const seme = Number(process.argv[2]);
const ritmo = Number(process.argv[3] ?? 50);
const s = creaPartita(seme);
while (!s.finita) {
  const k = ritmo > 0 ? s.tick % ritmo : -1;
  passo(s, k === 0 ? [IN.SALTO_GIU] : k === 12 ? [IN.SALTO_SU] : []);
}
process.stdout.write(JSON.stringify(risultato(s)));
