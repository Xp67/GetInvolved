"""Stripe Connect onboarding of the organizer, through the ELEFIX broker.

ELEFIX is the Connect platform: the instance never sees a Stripe secret key. The panel
asks this module, which calls ELEFIX server-to-server with the instance token
(guide section 8, docs/ELEFIX.md):

- ``GET  /api/biglietteria/organizer/payments/status/``           -> ``GET connect/``
- ``POST /api/biglietteria/organizer/payments/connect/``          -> ``POST connect/`` (idempotent)
- ``POST /api/biglietteria/organizer/payments/account-session/``  -> ``POST connect/account-session/``
- ``GET  /api/biglietteria/organizer/payments/alerts/``           -> ``GET alerts/``

Onboarding runs with Stripe's Connect Embedded Components in the panel (ELEFIX exposes
no hosted account link). Without ELEFIX (local development, or broker down) the status
says so and the panel shows the fallback instead of an error: free tickets and the QR
keep working, only online sales wait for the connection.

Also the redirect of the fixed path ELEFIX/Stripe put in their emails
(``/admin-panel/impostazioni/pagamenti``, Airlance's path) to the panel's payments page.
"""
import logging
from urllib.parse import urlencode

import requests
from django.conf import settings
from django.http import HttpResponseRedirect
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms

logger = logging.getLogger(__name__)

# ELEFIX chiama Stripe dentro la stessa richiesta (crea l'account, aggiorna lo stato,
# apre la sessione dei componenti): 10 secondi a volte non bastavano e il pannello
# diceva "Il servizio pagamenti non risponde" anche se l'account era stato creato.
ELEFIX_TIMEOUT = 30

# Components the panel may ask a session for (ELEFIX's allowlist, minus `documents`).
ALLOWED_COMPONENTS = (
    'account_onboarding', 'account_management', 'notification_banner',
    'payments', 'payouts', 'balances',
)

# Surfaces the ELEFIX relay can append to the redirect (guide 8.5).
STRIPE_SURFACES = (
    'notification_banner', 'account_management', 'payouts', 'payments', 'balance', 'documents',
)


class ElefixUnavailable(Exception):
    """ELEFIX not configured or not reachable."""

    def __init__(self, code, detail, http_status=status.HTTP_503_SERVICE_UNAVAILABLE):
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.http_status = http_status


def can_manage_payments(user):
    if not user or not user.is_authenticated:
        return False
    return bool(user.is_super_admin or user.has_app_permission(Perms.PAYMENTS_MANAGE))


def elefix_configured():
    return bool(settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG and settings.ELEFIX_INSTANCE_AUTH_TOKEN)


def _call(method, path, body=None, params=None):
    """Call ELEFIX. Returns (status_code, json). Raises ElefixUnavailable."""
    if not elefix_configured():
        raise ElefixUnavailable('not_configured', 'Pagamenti online non configurati su questa installazione.')
    url = f'{settings.ELEFIX_BASE_URL}/api/v1/payments/instances/{settings.ELEFIX_INSTANCE_SLUG}/{path}'
    try:
        resp = requests.request(
            method, url, json=body, params=params, timeout=ELEFIX_TIMEOUT,
            headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN},
        )
    except requests.RequestException as exc:
        logger.warning('ELEFIX connect %s %s: %s', method, path, exc)
        raise ElefixUnavailable('elefix_unreachable', 'Il servizio pagamenti non risponde. Riprova tra qualche minuto.',
                                status.HTTP_502_BAD_GATEWAY) from exc
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    return resp.status_code, data


def _requirements(data):
    req = data.get('requirements_json') or {}
    if not isinstance(req, dict):
        req = {}
    return {
        'currently_due': list(req.get('currently_due') or []),
        'past_due': list(req.get('past_due') or []),
        'disabled_reason': req.get('disabled_reason') or '',
    }


def account_state(data):
    """connected | incomplete | not_connected, from ELEFIX's GET connect/."""
    if not data.get('connected'):
        return 'not_connected'
    ready = data.get('is_ready_for_payments')
    if ready is None:
        ready = bool(data.get('charges_enabled')) and bool(data.get('details_submitted'))
    return 'connected' if ready else 'incomplete'


def status_payload(data):
    requirements = _requirements(data)
    return {
        'available': True,
        'state': account_state(data),
        'connected': bool(data.get('connected')),
        # Istanza di ELEFIX stesso: incassa sull'account Stripe della piattaforma,
        # senza connected account da collegare né commissione.
        'platform_account': bool(data.get('is_platform')),
        'stripe_account_id': None if data.get('is_platform') else (data.get('stripe_account_id') or None),
        'charges_enabled': bool(data.get('charges_enabled')),
        'payouts_enabled': bool(data.get('payouts_enabled')),
        'details_submitted': bool(data.get('details_submitted')),
        'onboarding_completed': bool(data.get('onboarding_completed')),
        'requirements': requirements,
        'active_alerts_count': int(data.get('active_alerts_count') or 0),
        'last_synced_at': data.get('last_synced_at'),
        'publishable_key': settings.STRIPE_PUBLISHABLE_KEY,
    }


def _forbidden():
    return Response({'code': 'forbidden', 'detail': 'Permesso negato.'}, status=status.HTTP_403_FORBIDDEN)


def _unavailable(exc):
    return Response({'code': exc.code, 'detail': exc.detail}, status=exc.http_status)


def _upstream_error(code, data):
    logger.warning('ELEFIX connect error %s: %s', code, data)
    detail = 'Il servizio pagamenti ha risposto con un errore. Riprova tra qualche minuto.'
    return Response({'code': 'elefix_error', 'detail': detail, 'upstream_status': code},
                    status=status.HTTP_502_BAD_GATEWAY)


class PaymentsStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not can_manage_payments(request.user):
            return _forbidden()
        try:
            code, data = _call('GET', 'connect/')
        except ElefixUnavailable as exc:
            # A state, not an error: the page shows the fallback
            return Response({'available': False, 'state': 'unavailable', 'reason': exc.code, 'detail': exc.detail,
                             'publishable_key': settings.STRIPE_PUBLISHABLE_KEY})
        if code != 200:
            return Response({'available': False, 'state': 'unavailable', 'reason': 'elefix_error',
                             'detail': 'Il servizio pagamenti ha risposto con un errore. Riprova tra qualche minuto.',
                             'publishable_key': settings.STRIPE_PUBLISHABLE_KEY})
        return Response(status_payload(data))


class PaymentsConnectView(APIView):
    """Create the connected account (idempotent on ELEFIX)."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not can_manage_payments(request.user):
            return _forbidden()
        try:
            code, data = _call('POST', 'connect/', body={})
        except ElefixUnavailable as exc:
            return _unavailable(exc)
        if code not in (200, 201):
            return _upstream_error(code, data)
        payload = status_payload({'connected': True, **data})
        payload['created'] = bool(data.get('created'))
        return Response(payload, status=status.HTTP_201_CREATED if code == 201 else status.HTTP_200_OK)


class PaymentsAccountSessionView(APIView):
    """Client secret for Stripe's Connect Embedded Components (onboarding, management)."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not can_manage_payments(request.user):
            return _forbidden()
        components = request.data.get('components') or ['account_onboarding']
        if not isinstance(components, list) or not components or any(c not in ALLOWED_COMPONENTS for c in components):
            return Response({'code': 'invalid_components', 'detail': 'Componenti non validi.',
                             'allowed': list(ALLOWED_COMPONENTS)}, status=status.HTTP_400_BAD_REQUEST)
        try:
            code, data = _call('POST', 'connect/account-session/', body={'components': components})
        except ElefixUnavailable as exc:
            return _unavailable(exc)
        if code == 409:
            return Response({'code': 'not_connected', 'detail': 'Account Stripe non ancora creato: avvia il collegamento.'},
                            status=status.HTTP_409_CONFLICT)
        if code != 200 or not data.get('client_secret'):
            return _upstream_error(code, data)
        return Response({'client_secret': data['client_secret'], 'expires_at': data.get('expires_at'),
                         'publishable_key': settings.STRIPE_PUBLISHABLE_KEY})


class PaymentsAlertsView(APIView):
    """Active Stripe alerts (KYC, disputes, failed payouts). Empty list when ELEFIX is down."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not can_manage_payments(request.user):
            return _forbidden()
        try:
            code, data = _call('GET', 'alerts/')
        except ElefixUnavailable as exc:
            return Response({'available': False, 'reason': exc.code, 'results': []})
        if code != 200:
            return Response({'available': False, 'reason': 'elefix_error', 'results': []})
        keep = ('id', 'kind', 'severity', 'title', 'body', 'stripe_surface', 'relay_url', 'created_at')
        results = [{k: a.get(k) for k in keep} for a in (data.get('results') or []) if isinstance(a, dict)]
        return Response({'available': True, 'results': results})


def legacy_payments_redirect(request):
    """``/admin-panel/impostazioni/pagamenti`` (link fixed in ELEFIX/Stripe emails) -> panel payments page."""
    query = {'section': 'pagamenti'}
    surface = request.GET.get('stripe_surface', '')
    if surface in STRIPE_SURFACES:
        query['stripe_surface'] = surface
    prefix = getattr(settings, 'ADMIN_SPA_PREFIX', 'gestione').strip('/')
    return HttpResponseRedirect(f'/{prefix}/dashboard?{urlencode(query)}')
