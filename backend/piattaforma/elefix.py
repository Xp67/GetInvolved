"""Chiamate server-to-server verso ELEFIX per i servizi di piattaforma.

Tutte con ``X-Elefix-Auth-Token`` (token dell'istanza, mai nel browser) e timeout
brevi: il pannello e il sito non devono mai aspettare ELEFIX. Chi chiama decide
cosa fare quando ELEFIX non risponde (di regola: fail-open, guida §20.5).
"""
from __future__ import annotations

import logging

import requests
from django.conf import settings

log = logging.getLogger(__name__)

# connessione, lettura: una pagina del pannello non resta appesa a ELEFIX
TIMEOUT = (3, 5)


class ElefixNonDisponibile(Exception):
    """ELEFIX non configurato, non raggiungibile o con una risposta inattesa."""

    def __init__(self, reason: str, status: int | None = None):
        super().__init__(reason)
        self.reason = reason
        self.status = status


def configurato() -> bool:
    return bool(settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_AUTH_TOKEN)


def url_istanza(percorso: str) -> str:
    """``{ELEFIX_BASE_URL}/api/v1/billing/instances/{slug}/<percorso>``."""
    return f"{settings.ELEFIX_BASE_URL}/api/v1/billing/instances/{settings.ELEFIX_INSTANCE_SLUG}/{percorso}"


def get_json(url: str, params: dict | None = None, timeout=TIMEOUT) -> dict:
    """GET verso ELEFIX; un dict se la risposta è 200 e JSON, altrimenti ElefixNonDisponibile."""
    if not configurato():
        raise ElefixNonDisponibile("elefix_not_configured")
    try:
        resp = requests.get(url, params=params, timeout=timeout,
                            headers={"X-Elefix-Auth-Token": settings.ELEFIX_INSTANCE_AUTH_TOKEN})
        data = resp.json() if resp.content else {}
    except (requests.RequestException, ValueError) as exc:
        log.warning("ELEFIX non raggiungibile (%s): %s", url, exc)
        raise ElefixNonDisponibile("elefix_unreachable") from exc
    if resp.status_code != 200 or not isinstance(data, dict):
        log.warning("ELEFIX %s: HTTP %s", url, resp.status_code)
        raise ElefixNonDisponibile("elefix_error", status=resp.status_code)
    return data


def portale_url(percorso: str = "/client/billing") -> str:
    """Pagina del portale cliente ELEFIX (navigazione del browser: indirizzo pubblico, §26.0)."""
    base = settings.ELEFIX_PUBLIC_BASE_URL
    return f"{base}{percorso}" if base else ""
