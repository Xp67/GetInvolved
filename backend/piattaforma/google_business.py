"""Add-on Google Business Profile (guida ELEFIX §21): logica lato GetInvolved.

ELEFIX fa solo da *OAuth bridge*: apre la consent screen, scambia il codice e ci manda
il ``refresh_token`` (``oauth/complete/``). Poi parliamo **direttamente** con Google
(§21.5): ELEFIX non vede né gli access token né i dati.

Cosa sincronizziamo (un brand di eventi non ha orari d'apertura):

- gruppo ``profilo``: nome (``title``) e descrizione (``profile.description``);
- gruppo ``contatti``: telefono (``phoneNumbers.primaryPhone``) e sito (``websiteUri``);
- recensioni: lette al pull e salvate in ``RecensioneGoogle``; le risposte partono dal
  pannello verso Google.

Pull: solo quando lo chiede ELEFIX (cron ogni 6 ore, ``pull/``) o a mano dal pannello
con un limite (quota Google condivisa fra tutti i clienti ELEFIX, §21.7). Push: subito
dopo una modifica nel pannello, solo se la sede è ``VERIFIED`` (§21.6).
Conflitti per gruppo: se sono cambiati sia Google sia il pannello dopo l'ultima
sincronizzazione vince Google (l'API non dice quando è cambiato un campo; un push
riuscito non lascia conflitti) e i valori del pannello sovrascritti restano in
``SchedaGoogle.ultimo_conflitto``.
"""
from __future__ import annotations

import hashlib
import json
import logging
from urllib.parse import urlencode

import requests
from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from . import addons, cifratura
from .models import GoogleBusinessConnection, RecensioneGoogle, SchedaGoogle

log = logging.getLogger(__name__)

SLUG = "google_business"
TOKEN_URL = "https://oauth2.googleapis.com/token"
INFO_API = "https://mybusinessbusinessinformation.googleapis.com/v1"
ACCOUNT_API = "https://mybusinessaccountmanagement.googleapis.com/v1"
VERIFICATION_API = "https://mybusinessverifications.googleapis.com/v1"
REVIEWS_API = "https://mybusiness.googleapis.com/v4"
TIMEOUT = (5, 10)
ACCESS_TOKEN_CACHE_KEY = "gbp:access_token"
PULL_MANUALE_CACHE_KEY = "gbp:pull_manuale"
PULL_MANUALE_SECONDI = 600  # un "Aggiorna da Google" ogni 10 minuti
RISPOSTA_MAX = 4096  # limite Google per la risposta a una recensione

GRUPPI = {
    "profilo": ("nome", "descrizione"),
    "contatti": ("telefono", "sito"),
}
UPDATE_MASK = {
    "profilo": ("title", "profile.description"),
    "contatti": ("phoneNumbers", "websiteUri"),
}
STELLE = {"ONE": 1, "TWO": 2, "THREE": 3, "FOUR": 4, "FIVE": 5}


class GoogleBusinessErrore(Exception):
    """Errore pulito verso il pannello: ``code`` stabile, ``status`` HTTP."""

    def __init__(self, code: str, detail: str, status: int = 409):
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.status = status


# --- stato ------------------------------------------------------------------------

def addon_attivo() -> bool:
    return addons.addon_attivo(SLUG)


def connessione() -> GoogleBusinessConnection | None:
    return GoogleBusinessConnection.objects.order_by("id").first()


def scheda() -> SchedaGoogle:
    s = SchedaGoogle.objects.order_by("id").first()
    if s is None:
        # Prima volta: si parte dal nome e dalla descrizione del sito
        s = SchedaGoogle.objects.create(
            nome=(settings.SITE_NAME or "")[:100], descrizione=(getattr(settings, "SITE_DESCRIPTION", "") or "")[:750],
            sito=getattr(settings, "SITE_URL", "") or "",
        )
    return s


def connect_url(return_to: str) -> str:
    """CTA "Connetti con Google" (§21.8.4): navigazione del browser → indirizzo PUBBLICO di ELEFIX."""
    base = settings.ELEFIX_PUBLIC_BASE_URL
    if not (base and settings.ELEFIX_INSTANCE_SLUG):
        return ""
    query = urlencode({"instance_slug": settings.ELEFIX_INSTANCE_SLUG, "return_to": return_to})
    return f"{base}/api/v1/integrations/google-business/oauth/init/?{query}"


# --- contratto ELEFIX (chiamato da ELEFIX) ------------------------------------------

def salva_refresh_token(refresh_token: str, account_id: str = "", location_id: str = "") -> GoogleBusinessConnection:
    """oauth/complete/: un solo collegamento; un nuovo consenso sostituisce il precedente."""
    conn = connessione() or GoogleBusinessConnection()
    if conn.pk and location_id and location_id != conn.location_id:
        conn.location_title = ""
    conn.refresh_token_cifrato = cifratura.cifra(refresh_token)
    if account_id:
        conn.account_id = account_id[:100]
    if location_id:
        conn.location_id = location_id[:100]
    conn.last_error = ""
    conn.save()
    cache.delete(ACCESS_TOKEN_CACHE_KEY)
    return conn


def scollega() -> bool:
    """disconnect-notify/ (o "Scollega" nel pannello): via token e sede; scheda e recensioni restano."""
    cache.delete(ACCESS_TOKEN_CACHE_KEY)
    deleted, _ = GoogleBusinessConnection.objects.all().delete()
    return bool(deleted)


# --- Google: token e chiamate -------------------------------------------------------

def _access_token(conn: GoogleBusinessConnection) -> str:
    cached = cache.get(ACCESS_TOKEN_CACHE_KEY)
    if cached:
        return cached
    refresh = cifratura.decifra(conn.refresh_token_cifrato)
    if not refresh:
        raise GoogleBusinessErrore("ricollega", "Collegamento a Google non leggibile: ricollega l'account.")
    if not (settings.GOOGLE_BUSINESS_OAUTH_CLIENT_ID and settings.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET):
        raise GoogleBusinessErrore("non_configurato", "Credenziali OAuth di ELEFIX mancanti: l'add-on non è attivo su questa istanza.", 503)
    try:
        resp = requests.post(TOKEN_URL, timeout=TIMEOUT, data={
            "grant_type": "refresh_token", "refresh_token": refresh,
            "client_id": settings.GOOGLE_BUSINESS_OAUTH_CLIENT_ID,
            "client_secret": settings.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET,
        })
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        log.warning("Google OAuth non raggiungibile: %s", exc)
        raise GoogleBusinessErrore("google_non_disponibile", "Google non risponde: riprova tra poco.", 502)
    if resp.status_code != 200 or not data.get("access_token"):
        if data.get("error") == "invalid_grant":
            _segna_errore(conn, "Accesso a Google revocato o scaduto: ricollega l'account.")
            raise GoogleBusinessErrore("ricollega", "Accesso a Google revocato o scaduto: ricollega l'account.")
        raise GoogleBusinessErrore("google_non_disponibile", "Google non ha rinnovato l'accesso: riprova tra poco.", 502)
    # Google dà 1 ora: lo teniamo 50 minuti al massimo (§21.5)
    ttl = max(60, min(int(data.get("expires_in") or 3600) - 600, 3000))
    cache.set(ACCESS_TOKEN_CACHE_KEY, data["access_token"], ttl)
    return data["access_token"]


def _segna_errore(conn: GoogleBusinessConnection, testo: str):
    GoogleBusinessConnection.objects.filter(pk=conn.pk).update(last_error=testo[:1000], updated_at=timezone.now())
    conn.last_error = testo


def _google(conn, method: str, url: str, **kwargs) -> dict:
    token = _access_token(conn)
    try:
        resp = requests.request(method, url, timeout=TIMEOUT, headers={"Authorization": f"Bearer {token}"}, **kwargs)
        data = resp.json() if resp.content else {}
    except (requests.RequestException, ValueError) as exc:
        log.warning("Google Business non raggiungibile (%s %s): %s", method, url, exc)
        raise GoogleBusinessErrore("google_non_disponibile", "Google non risponde: riprova tra poco.", 502)
    if resp.status_code == 401:
        cache.delete(ACCESS_TOKEN_CACHE_KEY)
        raise GoogleBusinessErrore("ricollega", "Google ha rifiutato l'accesso: ricollega l'account.")
    if resp.status_code >= 400:
        message = ((data.get("error") or {}).get("message") if isinstance(data, dict) else "") or f"HTTP {resp.status_code}"
        log.warning("Google Business %s %s: %s", method, url, message)
        if resp.status_code == 429:
            raise GoogleBusinessErrore("quota_google", "Limite di richieste a Google raggiunto: riprova più tardi.", 429)
        raise GoogleBusinessErrore("google_rifiuta", f"Google ha rifiutato la richiesta: {message}", 502)
    return data if isinstance(data, dict) else {}


def _richiedi_collegamento() -> GoogleBusinessConnection:
    if not addon_attivo():
        raise GoogleBusinessErrore("addon_non_attivo", "L'add-on Google Business Profile non è attivo.", 403)
    conn = connessione()
    if conn is None:
        raise GoogleBusinessErrore("non_collegato", "Collega prima l'account Google.")
    return conn


def _richiedi_sede() -> GoogleBusinessConnection:
    conn = _richiedi_collegamento()
    if not (conn.account_id and conn.location_id):
        raise GoogleBusinessErrore("sede_da_scegliere", "Scegli la scheda Google da collegare.")
    return conn


def elenco_sedi() -> list[dict]:
    """Schede Google che l'account collegato può gestire, per sceglierne una."""
    conn = _richiedi_collegamento()
    accounts = _google(conn, "GET", f"{ACCOUNT_API}/accounts").get("accounts") or []
    sedi = []
    for account in accounts[:20]:
        name = account.get("name") or ""
        if not name:
            continue
        data = _google(conn, "GET", f"{INFO_API}/{name}/locations",
                       params={"readMask": "name,title,storefrontAddress", "pageSize": 100})
        for loc in data.get("locations") or []:
            address = loc.get("storefrontAddress") or {}
            sedi.append({
                "account_id": name, "account_nome": account.get("accountName") or "",
                "location_id": loc.get("name") or "", "titolo": loc.get("title") or "",
                "indirizzo": ", ".join(filter(None, [" ".join(address.get("addressLines") or []), address.get("locality")])),
            })
    return sedi


def scegli_sede(account_id: str, location_id: str) -> GoogleBusinessConnection:
    conn = _richiedi_collegamento()
    if not (account_id.startswith("accounts/") and location_id.startswith("locations/")):
        raise GoogleBusinessErrore("sede_non_valida", "Scheda Google non valida.", 400)
    if not any(s["account_id"] == account_id and s["location_id"] == location_id for s in elenco_sedi()):
        raise GoogleBusinessErrore("sede_non_valida", "Questa scheda non è dell'account Google collegato.", 400)
    conn.account_id, conn.location_id, conn.location_title = account_id, location_id, ""
    conn.save()
    # Sede nuova: lo stato di sincronizzazione precedente non vale più
    s = scheda()
    s.sync, s.ultimo_conflitto = {}, {}
    s.save(update_fields=["sync", "ultimo_conflitto", "updated_at"])
    return conn


# --- sincronizzazione ---------------------------------------------------------------

def _impronta(valori: dict) -> str:
    return hashlib.sha256(json.dumps(valori, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:32]


def _valori_locali(s: SchedaGoogle, gruppo: str) -> dict:
    return {campo: (getattr(s, campo) or "").strip() for campo in GRUPPI[gruppo]}


def _valori_remoti(location: dict) -> dict:
    return {
        "profilo": {
            "nome": (location.get("title") or "").strip(),
            "descrizione": ((location.get("profile") or {}).get("description") or "").strip(),
        },
        "contatti": {
            "telefono": ((location.get("phoneNumbers") or {}).get("primaryPhone") or "").strip(),
            "sito": (location.get("websiteUri") or "").strip(),
        },
    }


def _corpo_patch(s: SchedaGoogle, gruppo: str) -> dict:
    if gruppo == "profilo":
        return {"title": s.nome, "profile": {"description": s.descrizione}}
    return {"phoneNumbers": {"primaryPhone": s.telefono}, "websiteUri": s.sito}


def _stato_verifica(conn) -> str:
    try:
        data = _google(conn, "GET", f"{VERIFICATION_API}/{conn.location_id}/VoiceOfMerchantState")
    except GoogleBusinessErrore as exc:
        if exc.code == "ricollega":
            raise
        return GoogleBusinessConnection.UNKNOWN
    if data.get("hasVoiceOfMerchant"):
        return GoogleBusinessConnection.VERIFIED
    if data.get("complyWithGuidelines"):  # sede sospesa per le linee guida di Google
        return GoogleBusinessConnection.SUSPENDED
    return GoogleBusinessConnection.UNVERIFIED


def _salva_recensioni(conn, reviews: list) -> int:
    n = 0
    for r in reviews:
        name = r.get("name")
        if not name:
            continue
        reply = r.get("reviewReply") or {}
        RecensioneGoogle.objects.update_or_create(review_name=name[:300], defaults={
            "location_id": conn.location_id,
            "autore": ((r.get("reviewer") or {}).get("displayName") or "")[:200],
            "voto": STELLE.get(r.get("starRating") or ""),
            "testo": r.get("comment") or "",
            "creata_at": parse_datetime(r.get("createTime") or "") if r.get("createTime") else None,
            "aggiornata_at": parse_datetime(r.get("updateTime") or "") if r.get("updateTime") else None,
            "risposta": reply.get("comment") or "",
            "risposta_at": parse_datetime(reply.get("updateTime") or "") if reply.get("updateTime") else None,
        })
        n += 1
    return n


def _recensioni(conn) -> list:
    """Le ultime recensioni (fino a 200, 4 pagine: la quota Google è condivisa)."""
    url = f"{REVIEWS_API}/{conn.account_id}/{conn.location_id}/reviews"
    reviews, token = [], None
    for _ in range(4):
        params = {"pageSize": 50, "orderBy": "updateTime desc"}
        if token:
            params["pageToken"] = token
        data = _google(conn, "GET", url, params=params)
        reviews += data.get("reviews") or []
        token = data.get("nextPageToken")
        if not token:
            break
    return reviews


def pull() -> dict:
    """Legge da Google scheda, stato di verifica e recensioni; applica le modifiche remote."""
    conn = _richiedi_sede()
    location = _google(conn, "GET", f"{INFO_API}/{conn.location_id}",
                       params={"readMask": "name,title,profile,phoneNumbers,websiteUri"})
    remoti = _valori_remoti(location)
    s = scheda()
    sync = dict(s.sync or {})
    applicati, conflitti, da_spingere = [], {}, []
    for gruppo in GRUPPI:
        stato = dict(sync.get(gruppo) or {})
        h_remoto = _impronta(remoti[gruppo])
        h_locale = _impronta(_valori_locali(s, gruppo))
        h_sync = stato.get("impronta")
        if h_remoto == h_sync:
            if h_locale != h_sync:
                da_spingere.append(gruppo)  # un push precedente non è andato: si ritenta
            continue
        if h_sync and h_locale != h_sync and h_locale != h_remoto:
            conflitti[gruppo] = _valori_locali(s, gruppo)
        for campo, valore in remoti[gruppo].items():
            setattr(s, campo, valore)
        stato.update({"impronta": h_remoto, "sincronizzato_at": timezone.now().isoformat()})
        sync[gruppo] = stato
        applicati.append(gruppo)
    s.sync = sync
    if conflitti:
        s.ultimo_conflitto = {"at": timezone.now().isoformat(), "gruppi": conflitti}
    s.save()

    conn.location_title = (location.get("title") or conn.location_title)[:200]
    conn.verified_status = _stato_verifica(conn)
    n_recensioni = _salva_recensioni(conn, _recensioni(conn))
    conn.last_pull_at = timezone.now()
    conn.last_error = ""
    conn.save()
    spinti = push(gruppi=da_spingere) if da_spingere else []
    return {"applicati": applicati, "conflitti": list(conflitti), "spinti": spinti, "recensioni": n_recensioni}


def pull_manuale() -> dict:
    """"Aggiorna da Google" del pannello: al massimo uno ogni 10 minuti."""
    if not cache.add(PULL_MANUALE_CACHE_KEY, True, PULL_MANUALE_SECONDI):
        raise GoogleBusinessErrore("troppo_presto", "Già aggiornato da poco: riprova fra qualche minuto.", 429)
    return pull()


def aggiorna_scheda(valori: dict) -> dict:
    """Salva la scheda nel pannello e la manda subito a Google se si può."""
    s = scheda()
    cambiati = []
    for gruppo, campi in GRUPPI.items():
        prima = _valori_locali(s, gruppo)
        for campo in campi:
            if campo in valori:
                setattr(s, campo, (valori[campo] or "").strip())
        if _valori_locali(s, gruppo) != prima:
            cambiati.append(gruppo)
    s.full_clean(exclude=["sync", "ultimo_conflitto"])
    s.save()
    esito = {"salvati": cambiati, "spinti": [], "in_pausa": ""}
    conn = connessione()
    if not cambiati or conn is None or not addon_attivo() or not conn.location_id:
        return esito
    if conn.verified_status != GoogleBusinessConnection.VERIFIED:
        esito["in_pausa"] = "La scheda Google non è verificata: le modifiche partono quando Google la verifica."
        return esito
    esito["spinti"] = push(gruppi=cambiati)
    return esito


def push(gruppi) -> list[str]:
    """PATCH su Google dei gruppi indicati; aggiorna l'impronta solo se Google accetta."""
    conn = _richiedi_sede()
    if conn.verified_status != GoogleBusinessConnection.VERIFIED:
        return []
    s = scheda()
    sync = dict(s.sync or {})
    spinti = []
    for gruppo in gruppi:
        try:
            _google(conn, "PATCH", f"{INFO_API}/{conn.location_id}",
                    params={"updateMask": ",".join(UPDATE_MASK[gruppo])}, json=_corpo_patch(s, gruppo))
        except GoogleBusinessErrore as exc:
            _segna_errore(conn, exc.detail)
            raise
        sync[gruppo] = {"impronta": _impronta(_valori_locali(s, gruppo)), "sincronizzato_at": timezone.now().isoformat()}
        spinti.append(gruppo)
    s.sync = sync
    s.save(update_fields=["sync", "updated_at"])
    GoogleBusinessConnection.objects.filter(pk=conn.pk).update(last_push_at=timezone.now(), last_error="")
    return spinti


def rispondi(recensione: RecensioneGoogle, testo: str) -> RecensioneGoogle:
    conn = _richiedi_sede()
    testo = (testo or "").strip()
    if not testo:
        raise GoogleBusinessErrore("risposta_vuota", "Scrivi la risposta.", 400)
    if len(testo) > RISPOSTA_MAX:
        raise GoogleBusinessErrore("risposta_lunga", f"Massimo {RISPOSTA_MAX} caratteri.", 400)
    data = _google(conn, "PUT", f"{REVIEWS_API}/{recensione.review_name}/reply", json={"comment": testo})
    recensione.risposta = data.get("comment") or testo
    recensione.risposta_at = parse_datetime(data.get("updateTime") or "") or timezone.now()
    recensione.save(update_fields=["risposta", "risposta_at"])
    return recensione


def cancella_risposta(recensione: RecensioneGoogle) -> RecensioneGoogle:
    conn = _richiedi_sede()
    _google(conn, "DELETE", f"{REVIEWS_API}/{recensione.review_name}/reply")
    recensione.risposta, recensione.risposta_at = "", None
    recensione.save(update_fields=["risposta", "risposta_at"])
    return recensione
