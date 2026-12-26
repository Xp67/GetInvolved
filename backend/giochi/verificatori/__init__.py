"""Controlli specifici di un gioco, oltre a quelli comuni (token, durata, limiti del punteggio).

Un verificatore riceve la partita (con seme e durata misurata) e il risultato già
controllato nella forma; solleva ``Rifiuto`` se qualcosa non torna e ritorna
``True`` se ha ricalcolato il punteggio da sé (partita "verificata").
Il nome si sceglie nel campo ``Gioco.verificatore`` dall'admin.

La fuga di Zucco si rigioca con lo stesso ``sim.js`` del browser: la copia sta in
``verificatori/zucco/regole/`` e la esegue ``verificatori/zucco/rigioca.mjs`` con Node
(vedi ``verificatori/zucco/AGGIORNA.md``).
"""

import json
import logging
import os
import shutil
import subprocess
from pathlib import Path

from ..conf import valore

log = logging.getLogger(__name__)


class Rifiuto(Exception):
    def __init__(self, codice, messaggio):
        super().__init__(messaggio)
        self.codice = codice
        self.messaggio = messaggio


class RigiocoNonRiuscito(Exception):
    """Il server non è riuscito a rigiocare (Node assente, errore, timeout): non è colpa del giocatore."""


TICK_ZUCCO = 60  # sim.js: TICK = 1/60
MAX_INPUT_ZUCCO = 50_000
COMANDI_ZUCCO = {1, 2, 3, 4, 5}  # IN di costanti.js: SALTO_GIU, SALTO_SU, SCIVOLA_GIU, SCIVOLA_SU, MAZZA

CARTELLA_ZUCCO = Path(__file__).resolve().parent / "zucco"
SCRIPT_ZUCCO = CARTELLA_ZUCCO / "rigioca.mjs"
# Variabili d'ambiente passate a Node: niente NODE_OPTIONS o altro che possa cambiarne il comportamento.
AMBIENTE_NODE = ("PATH", "SYSTEMROOT", "TEMP", "TMP")


def _intero(v):
    return isinstance(v, int) and not isinstance(v, bool)


def eseguibile_node():
    return valore("RIGIOCO_NODE") or shutil.which("node")


def rigioca_zucco(seme, entrate, versione):
    """Rigioca una partita con ``rigioca.mjs``. Ritorna il verdetto di Node (un dict).

    Solleva ``Rifiuto`` se la partita è troppo grande da rigiocare, ``RigiocoNonRiuscito``
    se il problema è del server.
    """
    richiesta = json.dumps({"seme": seme, "input": entrate, "versione": versione}, separators=(",", ":")).encode()
    if len(richiesta) > valore("RIGIOCO_MAX_BYTE"):
        raise Rifiuto("forma", "Partita troppo lunga.")
    node = eseguibile_node()
    if not node:
        raise RigiocoNonRiuscito("Node non trovato")
    ambiente = {k: os.environ[k] for k in AMBIENTE_NODE if k in os.environ}
    try:
        # Lista di argomenti, senza shell: niente di quello che arriva dal giocatore finisce in un comando.
        processo = subprocess.run(
            [node, "--max-old-space-size=128", str(SCRIPT_ZUCCO)],
            input=richiesta,
            capture_output=True,
            timeout=valore("RIGIOCO_TIMEOUT_S"),
            cwd=CARTELLA_ZUCCO,
            env=ambiente,
            shell=False,
            check=False,
        )
    except subprocess.TimeoutExpired as e:
        raise RigiocoNonRiuscito(f"timeout dopo {valore('RIGIOCO_TIMEOUT_S')} s") from e
    except OSError as e:
        raise RigiocoNonRiuscito(f"Node non avviabile: {e}") from e
    if processo.returncode != 0:
        errore = processo.stderr.decode("utf-8", "replace").strip()[-500:]
        raise RigiocoNonRiuscito(f"Node è uscito con {processo.returncode}: {errore}")
    try:
        esito = json.loads(processo.stdout.decode("utf-8").strip().splitlines()[-1])
    except (ValueError, IndexError) as e:
        raise RigiocoNonRiuscito("risposta di Node illeggibile") from e
    if not isinstance(esito, dict):
        raise RigiocoNonRiuscito("risposta di Node illeggibile")
    return esito


def _confronta_zucco(partita, dati, esito):
    """Confronta la partita rigiocata con quella dichiarata. Solleva Rifiuto se non torna."""
    if not esito.get("finita"):
        raise Rifiuto("rigioco", "La partita rigiocata dal server non finisce così.")
    if not esito.get("input_coerente"):
        raise Rifiuto("rigioco", "La partita rigiocata dal server non usa tutti i comandi inviati.")
    for campo in ("tick", "punteggio", "caramelle"):
        if esito.get(campo) != dati.get(campo, 0 if campo == "caramelle" else None):
            raise Rifiuto(
                "rigioco",
                f"La partita rigiocata dal server non torna ({campo} {esito.get(campo)} invece di {dati.get(campo)}).",
            )
    if "vinta" in dati and bool(dati["vinta"]) != bool(esito.get("vinta")):
        raise Rifiuto("rigioco", "La partita rigiocata dal server non torna (vittoria).")


def zucco(partita, risultato, tolleranza_s):
    """La fuga di Zucco: controlla i dati della partita, poi la rigioca con ``sim.js``.

    - partita rigiocata uguale a quella dichiarata: ``True`` (verificata), e punteggio e
      caramelle della partita diventano quelli rigiocati;
    - diversa: ``Rifiuto("rigioco", …)``;
    - rigioco non riuscito per colpa del server (Node assente, errore, timeout, copia delle
      regole di un'altra versione): ``False``, la partita resta valida ma non verificata, con un log.
    """
    dati = risultato["dati"]
    gioco = partita.gioco
    if gioco.versione_regole and str(dati.get("versione")) != gioco.versione_regole:
        raise Rifiuto("versione", "Il gioco è stato aggiornato: ricarica la pagina.")
    if not _intero(dati.get("versione")):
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
    if not _intero(tick) or tick < 0:
        raise Rifiuto("forma", "Partita non valida.")
    if tick / TICK_ZUCCO > partita.durata_misurata_s + tolleranza_s:
        raise Rifiuto("durata", "La partita dura più del tempo passato.")
    entrate = dati.get("input")
    if not isinstance(entrate, list) or len(entrate) > MAX_INPUT_ZUCCO:
        raise Rifiuto("forma", "Partita non valida.")
    precedente = 0
    for voce in entrate:
        if (
            not isinstance(voce, list)
            or len(voce) != 2
            or not _intero(voce[0])
            or not _intero(voce[1])
            or voce[1] not in COMANDI_ZUCCO
            or voce[0] < precedente
            or voce[0] > tick
        ):
            raise Rifiuto("forma", "Partita non valida.")
        precedente = voce[0]

    if not valore("RIGIOCO_ATTIVO"):
        return False
    try:
        esito = rigioca_zucco(partita.seme, entrate, dati["versione"])
    except RigiocoNonRiuscito as e:
        log.warning("Zucco, partita %s: rigioco non riuscito (%s). Resta valida ma non verificata.", partita.pk, e)
        return False
    if not esito.get("ok"):
        if esito.get("errore") == "forma":
            raise Rifiuto("forma", "Partita non valida.")
        # "versione": la copia di sim.js non è quella che usa il gioco. È il server da aggiornare
        # (verificatori/zucco/AGGIORNA.md), non il giocatore da rifiutare.
        log.error(
            "Zucco, partita %s: il server non può rigiocare la versione %s (regole copiate: %s, errore %s). "
            "Resta valida ma non verificata: aggiorna verificatori/zucco.",
            partita.pk, dati.get("versione"), esito.get("versione"), esito.get("errore"),
        )
        return False

    _confronta_zucco(partita, dati, esito)
    # In classifica va il punteggio rigiocato, non quello dichiarato (qui sono uguali, ma è questo che conta).
    partita.punteggio = esito["punteggio"]
    partita.caramelle = esito["caramelle"]
    return True


VERIFICATORI = {
    "zucco": zucco,
}
