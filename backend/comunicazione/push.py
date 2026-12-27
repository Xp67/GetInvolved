"""Client del broker push di ELEFIX per l'add-on "App Android" (guida §26.3-§26.4).

ELEFIX custodisce la service account di Firebase: noi registriamo i token dei telefoni e
chiediamo gli invii col token dell'istanza. Il token dell'istanza è un segreto e non può
stare nell'APK: per questo l'app passa da noi (``/api/push/devices/``) e non va da sola.

Regola zero (§26.0): queste chiamate partono dal backend, quindi usano l'indirizzo
interno ``ELEFIX_BASE_URL``. ``ELEFIX_PUSH_REGISTER_URL`` arriva con l'indirizzo pubblico
(pensato per i client): lo usiamo solo se manca quello interno.
"""
import logging

import requests
from django.conf import settings
from django.core.cache import cache

from piattaforma import addons
from .whatsapp import Esito

logger = logging.getLogger(__name__)

TIMEOUT = 5  # l'invio parte dal job: un ELEFIX lento non deve fermare tutta la coda
SPENTO_CACHE_KEY = "comunicazione:push_spento"
SPENTO_SECONDI = 300
MAX_DATA_CHIAVI = 16


def configurato():
    return bool(addons.addon_attivo("android_app") and settings.ELEFIX_INSTANCE_AUTH_TOKEN
                and (settings.ELEFIX_BASE_URL or settings.ELEFIX_PUSH_SEND_URL))


def attivo():
    return configurato() and not cache.get(SPENTO_CACHE_KEY)


def stato():
    return settings.ELEFIX_PUSH_STATUS or ("active" if configurato() else "locked")


def _headers():
    return {"X-Elefix-Auth-Token": settings.ELEFIX_INSTANCE_AUTH_TOKEN, "Content-Type": "application/json"}


def _register_url():
    if settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG:
        return f"{settings.ELEFIX_BASE_URL}/api/v1/push/instances/{settings.ELEFIX_INSTANCE_SLUG}/devices/"
    return settings.ELEFIX_PUSH_REGISTER_URL


def _send_url():
    return settings.ELEFIX_PUSH_SEND_URL or (
        f"{settings.ELEFIX_BASE_URL}/api/v1/push/instances/{settings.ELEFIX_INSTANCE_SLUG}/send/")


def registra_dispositivo(token, user_ref, piattaforma="android"):
    url = _register_url()
    if not url:
        return False
    try:
        r = requests.post(url, json={"token": token, "user_ref": user_ref, "platform": piattaforma},
                          headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        logger.warning("Push ELEFIX: registrazione non riuscita: %s", exc)
        return False
    if r.status_code != 200:
        logger.warning("Push ELEFIX: registrazione %s", r.status_code)
    return r.status_code == 200


def rimuovi_dispositivo(token):
    url = _register_url()
    if not url:
        return False
    try:
        r = requests.post(url + "unregister/", json={"token": token}, headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException:
        return False  # best effort: ELEFIX toglie comunque i token che FCM rifiuta
    return r.status_code == 200


def invia(user_ref, titolo, corpo, dati=None):
    """Una push all'utente ``user_ref`` (id dell'utente). Non solleva mai: ritorna un Esito.

    ``dati`` sono coppie stringa→stringa; per convenzione ``url`` è il percorso da aprire
    al tocco (§26.5-bis).
    """
    if not attivo():
        return Esito(False, "non_attivo")
    payload = {"title": titolo[:120], "body": corpo[:400], "user_ref": str(user_ref)}
    if dati:
        payload["data"] = {str(k): str(v) for k, v in list(dati.items())[:MAX_DATA_CHIAVI]}
    try:
        r = requests.post(_send_url(), json=payload, headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        logger.warning("Push ELEFIX non raggiungibile: %s", exc)
        return Esito(False, "irraggiungibile", ritentabile=True, dettaglio=str(exc)[:200])
    try:
        body = r.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    code = str(body.get("code") or body.get("status") or "")
    if r.status_code == 200:
        if body.get("status") == "sent" and int(body.get("delivered") or 0) > 0:
            return Esito(True, "inviata")
        return Esito(False, "nessun_dispositivo")
    logger.warning("Push ELEFIX: %s %s", r.status_code, code)
    if r.status_code == 403:
        cache.set(SPENTO_CACHE_KEY, code or "403", SPENTO_SECONDI)
        return Esito(False, "non_attivo", dettaglio=code)
    if r.status_code == 429:
        return Esito(False, "limite", ritentabile=True, dettaglio=str(body.get("retry_after_seconds") or ""))
    if r.status_code == 503:
        return Esito(False, "config_error", dettaglio=code)
    if r.status_code == 400:
        return Esito(False, f"errore_{code or 400}")
    return Esito(False, f"errore_{r.status_code}", ritentabile=r.status_code >= 500)
