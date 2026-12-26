"""Controlli specifici di un gioco, oltre a quelli comuni (token, durata, limiti del punteggio).

Un verificatore riceve la partita (con seme e durata misurata) e il risultato già
controllato nella forma; solleva ``Rifiuto`` se qualcosa non torna e ritorna
``True`` se ha ricalcolato il punteggio da sé (partita "verificata").
Il nome si sceglie nel campo ``Gioco.verificatore`` dall'admin.
"""


class Rifiuto(Exception):
    def __init__(self, codice, messaggio):
        super().__init__(messaggio)
        self.codice = codice
        self.messaggio = messaggio


TICK_ZUCCO = 60  # sim.js: TICK = 1/60
MAX_INPUT_ZUCCO = 50_000
COMANDI_ZUCCO_MAX_LUNGHEZZA = 20


def zucco(partita, risultato, tolleranza_s):
    """La fuga di Zucco: controlla che i dati della partita siano coerenti con seme, punteggio e durata.

    TODO(rigioco): il README di Zucco chiede che il server rigiochi la partita con lo stesso
    ``sim.js`` (seed + input → punteggio e caramelle). Il backend è in Python: serve un piccolo
    processo Node con ``rigioca(seed, input)`` oppure una riscrittura di sim.js. Finché non c'è,
    la partita resta ``verificata=False`` e vanno controllati a mano i primi in classifica.
    """
    dati = risultato["dati"]
    gioco = partita.gioco
    if gioco.versione_regole and str(dati.get("versione")) != gioco.versione_regole:
        raise Rifiuto("versione", "Il gioco è stato aggiornato: ricarica la pagina.")
    if dati.get("seed") != partita.seme:
        raise Rifiuto("seme", "La partita non usa il seme dato dal server.")
    if dati.get("prova"):
        raise Rifiuto("prova", "Le partite di prova non vanno in classifica.")
    if dati.get("punteggio") != risultato["punteggio"]:
        raise Rifiuto("incoerente", "Il punteggio non corrisponde ai dati della partita.")
    if dati.get("caramelle", 0) != risultato["caramelle"]:
        raise Rifiuto("incoerente", "Le caramelle non corrispondono ai dati della partita.")
    tick = dati.get("tick")
    if not isinstance(tick, int) or tick < 0:
        raise Rifiuto("forma", "Partita non valida.")
    if tick / TICK_ZUCCO > partita.durata_misurata_s + tolleranza_s:
        raise Rifiuto("durata", "La partita dura più del tempo passato.")
    entrate = dati.get("input")
    if not isinstance(entrate, list) or len(entrate) > MAX_INPUT_ZUCCO:
        raise Rifiuto("forma", "Partita non valida.")
    precedente = -1
    for voce in entrate:
        if (
            not isinstance(voce, list)
            or len(voce) != 2
            or not isinstance(voce[0], int)
            or not isinstance(voce[1], str)
            or len(voce[1]) > COMANDI_ZUCCO_MAX_LUNGHEZZA
            or voce[0] < precedente
            or voce[0] > tick
        ):
            raise Rifiuto("forma", "Partita non valida.")
        precedente = voce[0]
    return False


VERIFICATORI = {
    "zucco": zucco,
}
