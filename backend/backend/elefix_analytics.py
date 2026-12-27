"""Dashboard GA4 dell'istanza, già aggregata da ELEFIX (guida prodotti ELEFIX §7.5).

ELEFIX provisiona una property GA4 per ogni istanza e ne espone i numeri
(utenti, sessioni, pagine più viste, andamento a 7 giorni) in

    GET {ELEFIX_BASE_URL}/api/v1/analytics/self/dashboard/
    X-Elefix-Auth-Token: <ELEFIX_INSTANCE_AUTH_TOKEN>

Il browser non può avere il token dell'istanza: il pannello chiama
``GET /api/elefix/analytics/`` (staff col permesso ``site.stats_view``, il
Super Admin di base) e qui facciamo da tramite. Nessuna
credenziale GA4 nel container, nessuna chiamata a Google.

Risposta sempre ``200`` con un dict: ``{"available": false, "reason": ...}``
quando ELEFIX non è configurato (sviluppo locale), non risponde o GA4 non è
pronto; altrimenti il dict di ELEFIX con ``available: true``. Il pannello mostra
un segnaposto, mai un errore.

Nota: i numeri arrivano solo se il sito manda i dati a GA4 (gtag.js), oggi
spento in attesa del banner cookie (docs/ELEFIX_AUDIT.md, "Analytics").
"""
from __future__ import annotations

import logging

import requests
from django.conf import settings
from django.core.cache import cache
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms
from api.permissions import HasAppPermission
from luoghi.views import IsStaffMember

log = logging.getLogger(__name__)

CACHE_KEY = "elefix:analytics:dashboard"
CACHE_SECONDS = 300
TIMEOUT = (5, 10)


def dashboard_url() -> str:
    return f"{settings.ELEFIX_BASE_URL}/api/v1/analytics/self/dashboard/"


def fetch_dashboard() -> dict:
    if not (settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_AUTH_TOKEN):
        return {"available": False, "reason": "elefix_not_configured"}
    cached = cache.get(CACHE_KEY)
    if cached is not None:
        return cached
    try:
        resp = requests.get(
            dashboard_url(),
            headers={"X-Elefix-Auth-Token": settings.ELEFIX_INSTANCE_AUTH_TOKEN},
            timeout=TIMEOUT,
        )
        data = resp.json() if resp.content else {}
    except (requests.RequestException, ValueError) as exc:
        log.warning("analytics ELEFIX non raggiungibile: %s", exc)
        return {"available": False, "reason": "elefix_unreachable"}
    if resp.status_code != 200 or not isinstance(data, dict):
        log.warning("analytics ELEFIX: HTTP %s", resp.status_code)
        return {"available": False, "reason": "elefix_error"}
    data.setdefault("available", False)
    # Solo le risposte buone restano in cache: un GA4 "in preparazione" si riprova subito.
    if data["available"]:
        cache.set(CACHE_KEY, data, CACHE_SECONDS)
    return data


class AnalyticsDashboardView(APIView):
    # Sezione "Statistiche" del pannello: staff con site.stats_view.
    permission_classes = [IsStaffMember, HasAppPermission]
    required_permission = Perms.SITE_STATS_VIEW

    def get(self, request):
        return Response(fetch_dashboard())
