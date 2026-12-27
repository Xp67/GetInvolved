"""Accedi con Google tramite il broker SSO di ELEFIX (guida §29, servizio gratuito).

Giro nel browser (§29.4)::

    sito /login → ELEFIX .../google/init/ → Google → ELEFIX callback
      → GET /api/v1/auth/social/complete/?a=<asserzione>   (qui)
      → 302 /accesso-google#codice=<codice monouso>        (il sito)
      → POST /api/v1/auth/social/exchange/ {codice}        → token JWT

GetInvolved usa JWT, non sessioni: il completamento non può "fare login", quindi lascia un
codice monouso (120 s, in cache solo il suo sha256) nel *fragment* dell'URL, che non arriva
ai server né ai log, e la pagina del sito lo scambia con i token.

Dentro l'app Android (§29.12) il giro gira in Chrome: se nel ``next`` c'è il marcatore
``elefix_app=<challenge>`` il completamento rimanda allo schema dell'app
(``<ANDROID_APP_ID>://auth/social?code=…``) e l'app, nella sua WebView, apre
``GET /api/v1/auth/social/app/?code=&v=<verifier>``: se S256(verifier) torna con la
challenge, si riparte dal codice del browser, ma dentro l'app.

Collegamento agli account esistenti (§24.9, niente takeover): si entra nell'account che ha
la stessa email solo perché Google l'ha verificata. Se chi ha creato quell'account non ha
mai dimostrato di possedere l'email (nessun link monouso usato), la sua password viene
annullata (e con lei i token emessi, `backend/auth_tokens.py`), il consenso WhatsApp
revocato e i telefoni scollegati: chi l'aveva creato con l'email di un altro non ci entra
più, il proprietario vero rimette la password con "Password dimenticata?".
"""
import base64
import hashlib
import hmac
import logging
import re
import secrets
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import transaction
from django.http import HttpResponse, HttpResponseRedirect, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from . import asserzione
from .models import IdentitaSocial

logger = logging.getLogger(__name__)
User = get_user_model()

LOGIN_ERRORE = "/login?social_error="
PAGINA_RIENTRO = "/accesso-google"
PARAM_HANDOFF = "elefix_app"
TTL_CODICE = 120
PREFISSO_BROWSER = "accesso_social:browser:"
PREFISSO_APP = "accesso_social:app:"
CHALLENGE_RE = re.compile(r"^[A-Za-z0-9_-]{43}$")  # S256 in base64url senza "="
SCHEMA_RE = re.compile(r"^[a-z][a-z0-9+.\-]{2,}$")


def _hash(codice):
    return hashlib.sha256(codice.encode()).hexdigest()


def _salva_codice(prefisso, dati):
    codice = secrets.token_urlsafe(32)
    cache.set(prefisso + _hash(codice), dati, timeout=TTL_CODICE)
    return codice


def _prendi_codice(prefisso, codice):
    """Monouso: si cancella prima di qualunque verifica."""
    if not codice or len(codice) > 200:
        return None
    chiave = prefisso + _hash(codice)
    dati = cache.get(chiave)
    cache.delete(chiave)
    return dati if isinstance(dati, dict) else None


def safe_next(valore):
    """Solo percorsi interni: "/..." ma non "//host" né "/\\host"."""
    v = str(valore or "")
    if not v.startswith("/") or v.startswith("//") or v.startswith("/\\") or "\n" in v or "\r" in v:
        return "/"
    return v


def separa_handoff(next_path):
    """"/x?a=1&elefix_app=<c>" → ("<c>", "/x?a=1")."""
    parti = urlsplit(next_path or "")
    query = parse_qsl(parti.query, keep_blank_values=True)
    challenge = next((v for k, v in query if k == PARAM_HANDOFF), None)
    if not challenge:
        return None, next_path
    resto = urlencode([(k, v) for k, v in query if k != PARAM_HANDOFF])
    return challenge, urlunsplit(("", "", parti.path, resto, parti.fragment))


def attivo():
    return bool(settings.SOCIAL_LOGIN_ENABLED and settings.SOCIAL_LOGIN_BASE_URL and settings.ELEFIX_INSTANCE_SLUG
                and settings.ELEFIX_INSTANCE_AUTH_TOKEN)


def _errore(motivo):
    return HttpResponseRedirect(LOGIN_ERRORE + re.sub(r"[^a-z0-9_]", "", str(motivo).lower())[:40])


def _email_dimostrata(user):
    """Chi ha creato l'account ha dimostrato di leggere quella casella? (link monouso usato)"""
    from api.models import AccountToken

    if not user.has_usable_password():
        return True  # nessuna password da proteggere (creato da Google, o già annullata)
    return AccountToken.objects.filter(user=user, email__iexact=user.email, consumed_at__isnull=False).exists()


def _proteggi_account(user):
    """L'account esisteva con questa email ma nessuno l'aveva mai verificata: via la password
    (i token JWT già emessi decadono con lei), il numero WhatsApp e i telefoni collegati."""
    user.set_unusable_password()
    user.save(update_fields=["password"])
    try:
        from comunicazione.models import ContattoWhatsApp, DispositivoPush

        ContattoWhatsApp.objects.filter(user=user, revocato_il__isnull=True).update(revocato_il=timezone.now())
        DispositivoPush.objects.filter(user=user).delete()
    except Exception:  # noqa: BLE001 - la comunicazione è un'app a parte: non blocca l'accesso
        logger.exception("accesso Google: pulizia di WhatsApp e dispositivi non riuscita")
    logger.warning("accesso Google: account %s collegato a Google, password non verificata annullata", user.pk)


def _ruolo_predefinito():
    """``SOCIAL_LOGIN_DEFAULT_ROLE`` solo se è un ruolo da cliente: un valore sbagliato in
    ELEFIX non deve aprire il pannello a chiunque entri con Google."""
    from api.models import AppPermission, Role
    from api.permission_registry import CUSTOMER_PERMISSIONS

    nome = settings.SOCIAL_LOGIN_DEFAULT_ROLE
    if not nome:
        return None
    ruolo = Role.objects.filter(name__iexact=nome).first()
    if ruolo is None or ruolo.name == "Super Admin":
        return None
    extra = AppPermission.objects.filter(roles=ruolo).exclude(codename__in=CUSTOMER_PERMISSIONS).exists()
    return None if extra else ruolo


def _nuovo_utente(claims, email):
    base = re.sub(r"[^a-z0-9._-]", "", email.split("@")[0].lower())[:120] or "utente"
    username, n = base, 1
    while User.objects.filter(username=username).exists():
        username, n = f"{base}{n}", n + 1
    nome = " ".join(str(claims.get("name") or "").split())
    first, _, last = nome.partition(" ")
    user = User.objects.create_user(username=username, email=email, password=None,
                                    first_name=first[:150], last_name=last[:150])
    user.set_unusable_password()
    user.save(update_fields=["password"])
    ruolo = _ruolo_predefinito()
    if ruolo:
        user.roles.add(ruolo)
    return user


@transaction.atomic
def risolvi_utente(claims):
    """(user, esito) dove esito è 'esistente', 'collegato', 'protetto', 'nuovo' o un errore."""
    provider = str(claims.get("provider") or "google")[:20]
    sub = str(claims.get("sub") or "")[:255]
    email = str(claims.get("email") or "").strip().lower()
    if not email or "@" not in email:
        return None, "invalid_assertion"

    if sub:
        identita = IdentitaSocial.objects.select_related("user").filter(provider=provider, sub=sub).first()
        if identita:
            identita.email = email
            identita.save(update_fields=["email", "ultimo_accesso"])
            return identita.user, "esistente"

    user = User.objects.filter(email__iexact=email).first()
    esito = "collegato"
    if user is None:
        if settings.SOCIAL_LOGIN_ACCOUNT_POLICY != "jit":
            return None, "no_account"
        dominio = email.rsplit("@", 1)[-1]
        if settings.SOCIAL_LOGIN_ALLOWED_DOMAINS and dominio not in settings.SOCIAL_LOGIN_ALLOWED_DOMAINS:
            return None, "domain_not_allowed"
        user = _nuovo_utente(claims, email)
        esito = "nuovo"
    elif not user.is_active:
        return None, "account_disabled"
    elif not _email_dimostrata(user):
        _proteggi_account(user)
        esito = "protetto"
    if sub:
        IdentitaSocial.objects.get_or_create(provider=provider, sub=sub, defaults={"user": user, "email": email})
    return user, esito


@require_GET
def config(request):
    """GET /api/v1/auth/social/config/: il sito mostra "Accedi con Google" solo se ``enabled``.
    È anche la diagnostica di §29.11 (404 = versione senza il codice)."""
    on = attivo()
    return JsonResponse({
        "enabled": on,
        "base_url": settings.SOCIAL_LOGIN_BASE_URL if on else "",
        "providers": settings.SOCIAL_LOGIN_PROVIDERS if on else [],
        "slug": settings.ELEFIX_INSTANCE_SLUG if on else "",
        "policy": settings.SOCIAL_LOGIN_ACCOUNT_POLICY,
        # rientro nell'app Android possibile solo se l'istanza ha l'app (§29.12)
        "app_handoff": bool(settings.ANDROID_APP_ID),
    })


@require_GET
def complete(request):
    """GET /api/v1/auth/social/complete/: percorso fisso del contratto (§29.7)."""
    if request.GET.get("error"):
        return _errore(request.GET["error"])
    if not attivo():
        return _errore("not_enabled")
    claims = asserzione.verifica(request.GET.get("a", ""), segreto=settings.ELEFIX_INSTANCE_AUTH_TOKEN)
    if not claims or claims.get("slug") != settings.ELEFIX_INSTANCE_SLUG:
        return _errore("invalid_assertion")
    if claims.get("email_verified") is not True:
        return _errore("email_not_verified")

    # Il marcatore dell'app si legge dal next RICHIESTO, prima di ogni altra cosa (§29.12).
    challenge, next_pulito = separa_handoff(claims.get("next") or "/")
    if challenge is not None and not CHALLENGE_RE.match(challenge):
        return _errore("app_handoff_invalid")
    if challenge:
        schema = (settings.ANDROID_APP_ID or "").strip().lower()
        if not SCHEMA_RE.match(schema):
            return _errore("app_handoff_unavailable")

    user, esito = risolvi_utente(claims)
    if user is None:
        return _errore(esito)

    dati = {"user_id": user.pk, "next": safe_next(next_pulito), "esito": esito}
    if challenge:
        codice = _salva_codice(PREFISSO_APP, {**dati, "challenge": challenge})
        # Django non fa redirect verso schemi custom (DisallowedRedirect): Location a mano.
        resp = HttpResponse(status=302)
        resp["Location"] = f"{schema}://auth/social?{urlencode({'code': codice})}"
        return resp
    codice = _salva_codice(PREFISSO_BROWSER, dati)
    return HttpResponseRedirect(f"{PAGINA_RIENTRO}#{urlencode({'codice': codice})}")


@require_GET
def app_consume(request):
    """GET /api/v1/auth/social/app/?code=&v=: rientro nell'app Android (§29.12).

    Navigazione dalla WebView dell'app. Verificato il verifier, si emette il codice del
    browser e si torna alla pagina del sito che lo scambia con i token, nella WebView.
    """
    dati = _prendi_codice(PREFISSO_APP, request.GET.get("code", ""))
    if dati is None:
        return _errore("app_handoff_expired")
    verifier = request.GET.get("v", "")
    atteso = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    if not verifier or not hmac.compare_digest(atteso, str(dati.get("challenge") or "")):
        return _errore("app_handoff_invalid")
    codice = _salva_codice(PREFISSO_BROWSER, {k: v for k, v in dati.items() if k != "challenge"})
    return HttpResponseRedirect(f"{PAGINA_RIENTRO}#{urlencode({'codice': codice})}")


class ScambioRate(SimpleRateThrottle):
    scope = "social_exchange"
    rate = "30/min"

    def get_cache_key(self, request, view):
        ip = self.get_ident(request)
        if not ip:
            return None
        return self.cache_format % {"scope": self.scope, "ident": hashlib.sha256(ip.encode()).hexdigest()[:32]}


class ScambioView(APIView):
    """POST /api/v1/auth/social/exchange/ {codice, affiliated_to_code?}: codice → token JWT.

    ``affiliated_to_code`` (il codice del PR salvato dal sito) vale solo per un account
    appena creato, come nella registrazione con la password.
    """
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScambioRate]

    def post(self, request):
        dati = _prendi_codice(PREFISSO_BROWSER, str(request.data.get("codice") or ""))
        if dati is None:
            return Response({"code": "codice_scaduto", "detail": "Accesso scaduto: riprova con Google."}, status=400)
        user = User.objects.filter(pk=dati.get("user_id"), is_active=True).first()
        if user is None:
            return Response({"code": "account_disabled", "detail": "Account non attivo."}, status=400)
        if dati.get("esito") == "nuovo":
            self._affiliazione(user, str(request.data.get("affiliated_to_code") or "").strip())
        user.last_login = timezone.now()
        user.save(update_fields=["last_login"])
        refresh = RefreshToken.for_user(user)
        return Response({
            "access": str(refresh.access_token),
            "refresh": str(refresh),
            "next": safe_next(dati.get("next")),
            "nuovo": dati.get("esito") == "nuovo",
            "password_annullata": dati.get("esito") == "protetto",
        })

    @staticmethod
    def _affiliazione(user, codice):
        if not codice or len(codice) > 30:
            return
        capo = User.objects.filter(affiliate_code__iexact=codice).exclude(pk=user.pk).first()
        if capo:
            user.affiliated_to = capo
            user.affiliation_date = timezone.now()
            user.save(update_fields=["affiliated_to", "affiliation_date"])
