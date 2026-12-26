"""Client of the ELEFIX Google Wallet add-on. Every detail of the contract (paths, auth,
payload) lives in this module, so adapting to the add-on's final conventions is local.

The product never signs Wallet passes itself. Wallet trouble never blocks a sale or an
entry: failures are saved on the WalletPass row and retried later by the periodic job.
"""
import logging
from datetime import timedelta

import requests
from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from .models import WalletPass
from .utils import cents_str, event_end, event_start

logger = logging.getLogger(__name__)

TIMEOUT = 5
STATUS_CACHE_KEY = 'biglietteria:wallet:active'
STATUS_CACHE_SECONDS = 300
# Retry delays after a failure, in minutes
BACKOFF_MINUTES = [1, 5, 15, 60, 180, 720]

STATUS_PATH = '/api/v1/addons/google-wallet/status/'
PASSES_PATH = '/api/v1/addons/google-wallet/passes/'


class WalletUnavailable(Exception):
    """Timeout, network error or 5xx: try again later."""


class WalletInactive(Exception):
    """The add-on is not active for this instance (403 addon_inactive): hide the button."""


def _base_and_headers():
    # Injected by ELEFIX for product -> ELEFIX calls (RUNTIME_CONTRACT, layer 1)
    if settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_AUTH_TOKEN:
        return settings.ELEFIX_BASE_URL, {'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN}
    if settings.ELEFIX_API_URL and settings.ELEFIX_INSTANCE_TOKEN:
        return settings.ELEFIX_API_URL, {'Authorization': f'Bearer {settings.ELEFIX_INSTANCE_TOKEN}'}
    return None, None


def is_configured():
    return _base_and_headers()[0] is not None


def _request(method, path, body=None):
    base, headers = _base_and_headers()
    if base is None:
        raise WalletInactive('ELEFIX non configurato')
    try:
        resp = requests.request(method, f'{base}{path}', json=body, headers=headers, timeout=TIMEOUT)
    except requests.RequestException as exc:
        raise WalletUnavailable(str(exc)) from exc
    if resp.status_code == 403:
        try:
            code = resp.json().get('code')
        except ValueError:
            code = None
        if code in ('addon_inactive', 'addon_required'):
            cache.set(STATUS_CACHE_KEY, False, STATUS_CACHE_SECONDS)
            raise WalletInactive(code)
        raise WalletUnavailable(f'403 {resp.text[:200]}')
    if resp.status_code >= 400:
        raise WalletUnavailable(f'{resp.status_code} {resp.text[:200]}')
    try:
        return resp.json()
    except ValueError as exc:
        raise WalletUnavailable('risposta non JSON') from exc


def is_active(use_cache=True):
    """True if the add-on is active. Unknown (ELEFIX down) counts as not active."""
    if not is_configured():
        return False
    if use_cache:
        cached = cache.get(STATUS_CACHE_KEY)
        if cached is not None:
            return cached
    try:
        active = bool(_request('GET', STATUS_PATH).get('active'))
    except WalletInactive:
        active = False
    except WalletUnavailable as exc:
        logger.info('Wallet status unknown: %s', exc)
        cache.set(STATUS_CACHE_KEY, False, 60)
        return False
    cache.set(STATUS_CACHE_KEY, active, STATUS_CACHE_SECONDS)
    return active


def _logo_url(event, category):
    image = category.logo or event.organizer_logo
    if not image:
        return None
    url = f'{settings.BACKEND_PUBLIC_URL}{image.url}'
    # Google refuses images it cannot fetch
    return None if 'localhost' in url or '127.0.0.1' in url else url


def pass_payload(ticket):
    category = ticket.category
    event = category.event
    start, end = event_start(event), event_end(event)
    return {
        'ticket_code': str(ticket.ticket_code),
        'barcode_value': str(ticket.ticket_code),
        'holder_name': ticket.display_holder_name,
        'tier': category.name,
        'price': cents_str(ticket.unit_price_cents) if ticket.order_id else f'{category.price:.2f}',
        'currency': (ticket.order.currency if ticket.order_id else settings.BIGLIETTERIA_CURRENCY).upper(),
        'event': {
            'id': str(event.id),
            'title': event.title,
            'start': start.isoformat() if start else None,
            'end': end.isoformat() if end else None,
            'venue_name': event.location,
            'address': event.location,
            'logo_url': _logo_url(event, category),
        },
    }


def create_pass(ticket):
    """POST the pass (idempotent on ticket_code). Returns {'object_id', 'save_url'}."""
    return _request('POST', PASSES_PATH, pass_payload(ticket))


def set_state(ticket, state, holder_name=None):
    body = {'state': state}
    if holder_name:
        body['holder_name'] = holder_name
    return _request('PATCH', f'{PASSES_PATH}{ticket.ticket_code}/', body)


# --- Local state ----------------------------------------------------------------

def desired_state_for(ticket):
    from api.models import Ticket
    return WalletPass.STATE_ACTIVE if ticket.status in Ticket.ACTIVE_STATUSES else WalletPass.STATE_INACTIVE


def mark_ticket_changed(ticket):
    """Call after a ticket's status changes: the pass will follow at the next sync."""
    desired = desired_state_for(ticket)
    WalletPass.objects.filter(ticket=ticket).exclude(desired_state=desired).update(
        desired_state=desired, next_attempt_at=timezone.now(), attempts=0,
    )


def ensure_rows(tickets):
    for ticket in tickets:
        WalletPass.objects.get_or_create(ticket=ticket, defaults={'desired_state': desired_state_for(ticket)})


def sync_pass(wallet_pass):
    """Bring one pass in line with its ticket. Returns True when nothing is left to do."""
    ticket = wallet_pass.ticket
    try:
        if not wallet_pass.object_id:
            if wallet_pass.desired_state != WalletPass.STATE_ACTIVE:
                # Never created and no longer valid: nothing to do on Google's side
                wallet_pass.synced_state = wallet_pass.desired_state
                wallet_pass.save(update_fields=['synced_state', 'updated_at'])
                return True
            data = create_pass(ticket)
            wallet_pass.object_id = data.get('object_id', '')
            wallet_pass.save_url = data.get('save_url', '') or wallet_pass.save_url
            wallet_pass.synced_state = WalletPass.STATE_ACTIVE
        if wallet_pass.synced_state != wallet_pass.desired_state:
            data = set_state(ticket, wallet_pass.desired_state)
            wallet_pass.synced_state = data.get('state', wallet_pass.desired_state)
    except WalletInactive as exc:
        # Not an error: the add-on is off. Check again later without burning attempts.
        wallet_pass.last_error = f'add-on non attivo ({exc})'
        wallet_pass.next_attempt_at = timezone.now() + timedelta(hours=1)
        wallet_pass.save(update_fields=['last_error', 'next_attempt_at', 'updated_at'])
        return False
    except WalletUnavailable as exc:
        wallet_pass.attempts += 1
        delay = BACKOFF_MINUTES[min(wallet_pass.attempts - 1, len(BACKOFF_MINUTES) - 1)]
        wallet_pass.last_error = str(exc)[:1000]
        wallet_pass.next_attempt_at = timezone.now() + timedelta(minutes=delay)
        wallet_pass.save(update_fields=['attempts', 'last_error', 'next_attempt_at', 'updated_at'])
        logger.warning('Wallet sync failed for %s: %s', ticket.ticket_code, exc)
        return False
    wallet_pass.attempts = 0
    wallet_pass.last_error = ''
    wallet_pass.save()
    return True


def sync_due(limit=100):
    """Periodic job: create missing passes and push state changes."""
    if not is_configured():
        return 0
    done = 0
    due = WalletPass.objects.filter(next_attempt_at__lte=timezone.now()).select_related(
        'ticket__category__event', 'ticket__order', 'ticket__owner',
    ).order_by('next_attempt_at')
    for wallet_pass in due[:limit * 3]:
        if done >= limit:
            break
        if not wallet_pass.needs_sync:
            continue
        if wallet_pass.desired_state == WalletPass.STATE_ACTIVE and not wallet_pass.object_id and not is_active():
            continue
        sync_pass(wallet_pass)
        done += 1
    return done


def save_url_for(ticket):
    """Save URL for the 'Add to Google Wallet' button, creating the pass if needed.

    Raises WalletInactive (hide the button) or WalletUnavailable (try again later).
    """
    from api.models import Ticket
    if ticket.status not in Ticket.ACTIVE_STATUSES:
        raise WalletInactive('ticket_not_valid')
    with transaction.atomic():
        wallet_pass, _ = WalletPass.objects.get_or_create(ticket=ticket)
    if wallet_pass.save_url:
        return wallet_pass.save_url
    if not is_active():
        raise WalletInactive('addon_inactive')
    sync_pass(wallet_pass)
    if not wallet_pass.save_url:
        raise WalletUnavailable(wallet_pass.last_error or 'save_url non ancora disponibile')
    return wallet_pass.save_url
