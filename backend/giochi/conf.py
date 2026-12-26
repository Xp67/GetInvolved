"""Configurazione dell'app giochi.

I valori predefiniti stanno qui; in settings.py il dizionario ``GIOCHI`` può
sovrascriverne alcuni (vedi il blocco ``# --- giochi ---``).
"""

from django.conf import settings

PREDEFINITI = {
    # Sale della firma dei token di partita (la chiave resta SECRET_KEY).
    "SALE_TOKEN": "giochi.partita.v1",
    # Secondi di margine oltre la durata massima del gioco prima che il token scada.
    "MARGINE_TOKEN_S": 60,
    # Tolleranza (secondi) fra la durata dichiarata dal gioco e il tempo misurato dal server.
    "TOLLERANZA_DURATA_S": 5,
    # Limiti di richieste (formato DRF: "N/s", "N/min", "N/hour", "N/day").
    "LIMITI": {
        "avvio_utente": "20/min",
        "avvio_ip": "60/min",
        "risultato_utente": "20/min",
        "risultato_ip": "60/min",
    },
    # Partite aperte al giorno da uno stesso IP, tutti i giochi e tutti gli utenti insieme.
    "PARTITE_MAX_IP_GIORNO": 600,
    # Dimensione massima del campo "dati" del risultato, in byte di JSON.
    "DATI_MAX_BYTE": 256 * 1024,
    # Fuso orario in cui comincia la settimana della classifica settimanale (lunedì 00:00).
    "FUSO_SETTIMANA": "Europe/Rome",
    # Posizioni massime chieste alla classifica.
    "CLASSIFICA_MAX_N": 100,
    # Rigioco delle partite sul server (oggi solo Zucco, con Node: verificatori/zucco/).
    # Spento, o con Node assente o in errore, le partite restano valide ma non verificate.
    "RIGIOCO_ATTIVO": True,
    # Percorso di node; None = quello nel PATH.
    "RIGIOCO_NODE": None,
    # Secondi massimi per rigiocare una partita (12 minuti di gioco costano una decina di millisecondi).
    "RIGIOCO_TIMEOUT_S": 5,
    # Byte massimi della richiesta a Node (seme, input, versione).
    "RIGIOCO_MAX_BYTE": 256 * 1024,
    # Slug dei giochi in cui solo le partite verificate entrano in classifica (premi).
    # Le altre restano valide e contano per gli obiettivi di comunità. Es. ["zucco"].
    "VERIFICA_OBBLIGATORIA": [],
}


def valore(chiave):
    personalizzati = getattr(settings, "GIOCHI", {}) or {}
    if chiave == "LIMITI":
        return {**PREDEFINITI["LIMITI"], **personalizzati.get("LIMITI", {})}
    return personalizzati.get(chiave, PREDEFINITI[chiave])
