"""API dei servizi ELEFIX per il pannello e per il sito (docs/ELEFIX.md, "Servizi e add-on").

Pannello (login dello staff, permessi del registro):

- ``GET /api/elefix/servizi/`` (``services.view``): tutti gli add-on con stato, cosa
  sbloccano, fallback in uso e link al portale; più i servizi gratuiti.
- ``GET /api/elefix/pagespeed/`` (``services.view``): punteggi PageSpeed della home.
- ``/api/elefix/google-business/…`` (``services.google_business``): vedi ``gbp_views``.

Sito e chiunque (nessun login): ``GET /api/elefix/addons/`` → solo ``attivo`` e
``visibile`` per slug, per nascondere pulsanti e sezioni (nessun URL, nessun dettaglio).
"""
import os

from django.conf import settings
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms
from api.permissions import HasAppPermission

from . import addons, elefix, pagespeed

# Servizi inclusi (gratuiti) della guida e come li usa GetInvolved. ``stato``:
# usato · parziale (manca un pezzo, vedi nota) · non_applicabile · da_decidere.
SERVIZI_INCLUSI = [
    ("provisioning", "Provisioning e lifecycle", "§1-§5, §14", "usato",
     "Container, Postgres, Redis, volume degli upload, migrate e aggiornamenti da ELEFIX."),
    ("widget", "Widget feedback", "§6", "usato",
     "Pulsante di segnalazione nel pannello; mai sul sito pubblico (pagine d'acquisto)."),
    ("analytics", "Analytics GA4", "§7", "parziale",
     "Numeri nella sezione Statistiche del pannello; la raccolta sul sito (gtag) aspetta la scelta sul consenso ai cookie."),
    ("stripe", "Pagamenti Stripe Connect", "§8", "usato",
     "Vendita dei biglietti, avvisi KYC e dispute nella sezione Pagamenti."),
    ("dominio", "Dominio personalizzato", "§9", "usato", "busthorror.com collegato da ELEFIX."),
    ("magic_link", "Onboarding magic-link", "§10", "usato",
     "Il proprietario sceglie la password da /setup-account ed entra nel pannello."),
    ("token", "Token, piani e abbonamento", "§11", "non_applicabile",
     "Conteggio e fatturazione stanno su ELEFIX: GetInvolved non consuma token."),
    ("backup", "Backup automatici", "§12", "usato", "Backup notturno del database fatto da ELEFIX."),
    ("log", "Log ed eventi", "§13", "usato", "Log su stdout, visibili nel portale ELEFIX."),
    ("addon_listing", "Listing add-on e ui-flags", "§19, §20", "usato",
     "Questa pagina e la visibilità delle sezioni scelta dal portale."),
    ("email_account", "Email di servizio (account)", "§22", "usato",
     "Biglietti, conferme d'ordine e reset password, gratuite."),
    ("pagespeed", "PageSpeed Insights", "§23", "usato", "Punteggi della home qui sotto."),
    ("social_login", "Login con Google", "§29", "da_decidere",
     "Broker SSO gratuito di ELEFIX: pulsante «Accedi con Google» sul sito."),
]


def _stato_dinamico(chiave, stato):
    """Alcuni servizi gratuiti dipendono da env: se ELEFIX li accende, lo diciamo."""
    if chiave == "social_login" and str(os.getenv("SOCIAL_LOGIN_ENABLED", "")).strip() == "1":
        return "usato"
    if chiave == "widget" and not getattr(settings, "WIDGET_TOKEN", "") and not os.getenv("WIDGET_TOKEN"):
        return "parziale"
    return stato


def servizi_inclusi():
    return [{"chiave": k, "nome": n, "sezione_guida": sez, "stato": _stato_dinamico(k, st), "nota": nota}
            for k, n, sez, st, nota in SERVIZI_INCLUSI]


class ServiziView(APIView):
    permission_classes = [HasAppPermission]
    required_permission = Perms.SERVICES_VIEW

    def get(self, request):
        data = addons.panoramica(refresh=request.query_params.get("aggiorna") == "1")
        data["servizi_inclusi"] = servizi_inclusi()
        return Response(data)


class AddonFlagsView(APIView):
    """Pubblico: ``{"addons": {slug: {"attivo": bool, "visibile": bool}}}``. Mai un errore."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"addons": addons.flag_pubblici()})


class PageSpeedView(APIView):
    permission_classes = [HasAppPermission]
    required_permission = Perms.SERVICES_VIEW

    def get(self, request):
        data = pagespeed.fetch(request.query_params.get("days", 30))
        data["url"] = getattr(settings, "SITE_URL", "") or ""
        data["elefix_configurato"] = elefix.configurato()
        return Response(data)
