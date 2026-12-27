# Regole di La fuga di Zucco nel backend

Il server rigioca ogni partita di Zucco con le stesse regole del browser. Qui ci sono:

| File | |
|---|---|
| `regole/` | Copia identica di `sim.js` e dei moduli che importa, e solo quelli (oggi `boss.js`, `costanti.js`, `punti.js`). Origine: repo `halloween-2027`, cartella `14_Giochi_e_Community/giochi/zucco/src/` |
| `ORIGINE.json` | Versione delle regole (`VERSIONE` di `sim.js`), percorso e commit d'origine, impronta SHA-256 di ogni file |
| `rigioca.mjs` | Legge `{seme, input, versione}` da stdin, rigioca con `regole/sim.js`, scrive il risultato su stdout. Lo chiama `giochi/verificatori/__init__.py` |
| `aggiorna.mjs` | Ricopia le regole dal repo del gioco e controlla le copie |
| `package.json` | Solo `"type": "module"`: niente dipendenze, niente `npm install` |

I file in `regole/` non si toccano a mano: si ricopiano. Sono uguali all'origine con gli a capo LF (come li salva git), quindi il commento con l'origine sta qui e in `ORIGINE.json`, non dentro i file.

## Quando il gioco cambia le regole

Ogni modifica alle regole alza `VERSIONE` in `sim.js`. Allora, dalla cartella `backend`:

```sh
node giochi/verificatori/zucco/aggiorna.mjs <cartella del gioco>
# es. node giochi/verificatori/zucco/aggiorna.mjs ../../halloween-2027/14_Giochi_e_Community/giochi/zucco
```

Lo script copia `sim.js` più i moduli che importa (li trova da solo, e si ferma se `sim.js` importa qualcosa che non sta accanto a lui), scrive `ORIGINE.json` e avvisa se la versione non è quella di `crea_giochi.py`. Poi:

1. in `giochi/management/commands/crea_giochi.py` mettere `"versione_regole"` uguale alla nuova `VERSIONE`;
2. dopo il deploy, nell'admin, campo **Versione delle regole** del gioco `zucco`: lo stesso numero (`crea_giochi` non sovrascrive un gioco che esiste già);
3. lanciare i test: `python manage.py test giochi`.
4. ricopiare anche il gioco nel sito, dalla cartella `client`: `node src/giochi/zucco/aggiorna.mjs <cartella del gioco>` (controlla da solo che le regole siano uguali a queste).

Il backend va pubblicato **insieme** al gioco nuovo. Se il gioco arriva prima, le partite della versione nuova restano valide ma non verificate (il server non sa rigiocarle, e lo scrive nel log). Se arriva prima il backend con `versione_regole` già alzata, le partite della versione vecchia vengono rifiutate con «Il gioco è stato aggiornato: ricarica la pagina».

## Controllare le copie

```sh
node giochi/verificatori/zucco/aggiorna.mjs --controlla                       # copie integre e versione uguale a crea_giochi.py
node giochi/verificatori/zucco/aggiorna.mjs --controlla <cartella del gioco>  # in più: uguali a quelle del gioco
```

Esce con 1 e l'elenco dei problemi se qualcosa non torna. Il primo controllo lo fa anche il test `RegoleCopiateTest` in `giochi/tests/test_zucco.py`.
