"""Configurazione dell'app amici.

I valori predefiniti stanno qui; in settings.py il dizionario ``AMICI`` può
sovrascriverne alcuni.
"""

from django.conf import settings

PREDEFINITI = {
    # Richieste di amicizia mandate in 24 ore da un utente (contano anche quelle annullate).
    "RICHIESTE_MAX_GIORNO": 30,
    # Richieste in attesa che un utente può avere aperte insieme.
    "RICHIESTE_IN_ATTESA_MAX": 50,
    # Amici massimi per utente.
    "AMICI_MAX": 500,
    # Giorni in cui, dopo un rifiuto, chi ha mandato la richiesta non può rimandarla alla stessa persona.
    "GIORNI_DOPO_RIFIUTO": 30,
    # Risultati massimi di una ricerca per nickname.
    "RICERCA_MAX": 10,
    # Caratteri minimi per la ricerca per prefisso (sotto vale solo il nickname esatto).
    "RICERCA_MIN_PREFISSO": 3,
    # Limiti di richieste HTTP (formato DRF), per utente e per IP.
    "LIMITI": {
        "cerca_utente": "30/min",
        "invito_ip": "30/min",
        "scrittura_utente": "60/min",
    },
}


def valore(chiave):
    personalizzati = getattr(settings, "AMICI", {}) or {}
    if chiave == "LIMITI":
        return {**PREDEFINITI["LIMITI"], **personalizzati.get("LIMITI", {})}
    return personalizzati.get(chiave, PREDEFINITI[chiave])
