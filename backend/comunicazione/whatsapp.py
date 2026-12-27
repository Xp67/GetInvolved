"""Client dell'add-on WhatsApp Business di ELEFIX (guida §18). Tutto il contratto sta qui.

ELEFIX custodisce le credenziali Meta e fa da relay: noi chiamiamo

    POST {ELEFIX_BASE_URL}/api/v1/billing/instances/{slug}/whatsapp/send/

con ``X-Elefix-Auth-Token``. Si manda solo con ``WHATSAPP_ENABLED=1`` (pagamento attivo e
numero collegato con l'Embedded Signup). I messaggi sono modelli approvati da Meta
(modalità A): sono proattivi, fuori dalla finestra di 24 ore.

Le risposte ``403`` (``no_addon``, ``addon_locked``, ``signup_pending``) sono stati di
business: per qualche minuto non richiamiamo ELEFIX e chi aspettava riceve l'email o
legge l'avviso sul sito.
"""
import hashlib
import hmac
import logging
import re
from dataclasses import dataclass

import requests
from django.conf import settings
from django.core.cache import cache

from piattaforma import addons

logger = logging.getLogger(__name__)

TIMEOUT = 10  # consigliato dalla guida (§18.3)
SPENTO_CACHE_KEY = "comunicazione:whatsapp_spento"
SPENTO_SECONDI = 300
# Codici Meta che passano da soli (limiti di frequenza): si riprova più tardi.
META_RITENTABILI = {4, 80007, 130429, 131048, 131056}
E164_RE = re.compile(r"^\+[1-9]\d{7,14}$")


@dataclass
class Esito:
    ok: bool
    codice: str = ""
    ritentabile: bool = False
    wa_message_id: str = ""
    dettaglio: str = ""


def configurato():
    return bool(addons.addon_attivo("whatsapp") and settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG
                and settings.ELEFIX_INSTANCE_AUTH_TOKEN)


def attivo():
    return configurato() and not cache.get(SPENTO_CACHE_KEY)


def stato():
    """Stato per il pannello (§18.4.1): active / grace / pending_signup / locked."""
    return settings.WHATSAPP_STATUS or ("active" if configurato() else "locked")


def _base():
    return f"{settings.ELEFIX_BASE_URL}/api/v1/billing/instances/{settings.ELEFIX_INSTANCE_SLUG}/whatsapp"


def _headers():
    return {"X-Elefix-Auth-Token": settings.ELEFIX_INSTANCE_AUTH_TOKEN, "Content-Type": "application/json"}


def normalizza_numero(raw):
    """Numero in E.164 (+39...), o None se non lo è.

    Accetta spazi, trattini, punti e parentesi, il prefisso 00 e i cellulari italiani
    scritti senza prefisso (3xx xxx xxxx).
    """
    s = re.sub(r"[\s\-\.\(\)/]", "", str(raw or ""))
    if s.startswith("00"):
        s = "+" + s[2:]
    if not s.startswith("+"):
        if re.fullmatch(r"3\d{8,9}", s):
            s = "+39" + s
        else:
            return None
    return s if E164_RE.match(s) else None


def pulisci_variabile(valore, massimo=200):
    """Meta rifiuta a-capo, tabulazioni e più di 4 spazi di fila nei parametri dei modelli."""
    testo = " ".join(str(valore or "").split())
    if len(testo) > massimo:
        testo = testo[: massimo - 1].rstrip() + "…"
    return testo or "-"


def invia_modello(numero, modello, variabili, lingua=None):
    """Manda un modello approvato. Non solleva mai: ritorna un Esito."""
    if not attivo():
        return Esito(False, "non_attivo")
    payload = {
        "to": numero,
        "template": modello,
        "language_code": lingua or settings.WHATSAPP_TEMPLATE_LINGUA or "it",
        "variables": [pulisci_variabile(v) for v in variabili],
    }
    try:
        resp = requests.post(f"{_base()}/send/", json=payload, headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        logger.warning("WhatsApp ELEFIX non raggiungibile: %s", exc)
        return Esito(False, "irraggiungibile", ritentabile=True, dettaglio=str(exc)[:200])
    try:
        body = resp.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    code = str(body.get("code") or "")
    if resp.status_code == 200 and body.get("wa_message_id"):
        return Esito(True, "inviata", wa_message_id=str(body["wa_message_id"])[:120])
    logger.warning("WhatsApp ELEFIX: %s %s %s", resp.status_code, code, body.get("meta_code", ""))
    if resp.status_code == 403:
        # no_addon / addon_locked / signup_pending: l'add-on non c'è (ancora). Autoritativo.
        cache.set(SPENTO_CACHE_KEY, code or "403", SPENTO_SECONDI)
        return Esito(False, "non_attivo", dettaglio=code)
    if resp.status_code == 400:
        return Esito(False, "numero_non_valido" if code == "invalid_to" else f"errore_{code or 400}")
    if code == "meta_error":
        meta_code = body.get("meta_code")
        dettaglio = str(body.get("meta_message") or "")[:200]
        # 503 + meta_error = modello non approvato per quel nome o lingua (§18.3)
        if resp.status_code == 503 or meta_code == 132001:
            return Esito(False, "modello_non_approvato", dettaglio=dettaglio)
        return Esito(False, f"meta_{meta_code}", ritentabile=meta_code in META_RITENTABILI, dettaglio=dettaglio)
    if resp.status_code == 503:
        return Esito(False, "config_error", dettaglio=code)
    # 429, 5xx, risposte inattese: si riprova più tardi
    return Esito(False, f"errore_{resp.status_code}", ritentabile=resp.status_code == 429 or resp.status_code >= 500)


class CollegamentoErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def avvia_collegamento(return_to):
    """Embedded Signup (§18.4): chiede a ELEFIX l'URL firmato (vale 15 minuti) da aprire.

    Ritorna ``{"authorize_url": ...}`` oppure ``{"gia_collegato": "+39..."}``.
    Va chiamato al clic, mai al caricamento della pagina.
    """
    if not (settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG and settings.ELEFIX_INSTANCE_AUTH_TOKEN):
        raise CollegamentoErrore(503, "elefix_non_configurato", "Istanza non collegata a ELEFIX.")
    try:
        resp = requests.post(f"{_base()}/signup-init/", json={"return_to": return_to}, headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        logger.warning("WhatsApp signup-init: ELEFIX non raggiungibile: %s", exc)
        raise CollegamentoErrore(502, "non_disponibile", "ELEFIX non risponde: riprova tra poco.")
    try:
        body = resp.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    code = str(body.get("code") or "")
    if resp.status_code == 200 and body.get("authorize_url"):
        return {"authorize_url": body["authorize_url"], "scade_tra_secondi": body.get("expires_in_seconds", 900)}
    if resp.status_code == 200 and body.get("completed_sandbox"):
        return {"gia_collegato": "sandbox"}
    if resp.status_code == 409 and code == "already_connected":
        return {"gia_collegato": body.get("wa_display_phone_number") or settings.WHATSAPP_FROM_NUMBER}
    if resp.status_code == 403:
        raise CollegamentoErrore(403, "addon_required", "L'add-on WhatsApp non è attivo: attivalo dal portale ELEFIX.")
    if resp.status_code == 503:
        raise CollegamentoErrore(503, "meta_non_configurato", "WhatsApp non è ancora configurato su ELEFIX: scrivi al team.")
    raise CollegamentoErrore(502, "non_disponibile", "ELEFIX non ha risposto come previsto: riprova tra poco.")


def firma_valida(body, token_header, firma_header):
    """Token e firma HMAC degli inoltri di ELEFIX (§18.5), come per i pagamenti."""
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not token or not hmac.compare_digest(token_header or "", token):
        return False
    atteso = "sha256=" + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(firma_header or "", atteso)
