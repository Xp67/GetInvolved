"""Client of the ELEFIX Google Wallet add-on (ELEFIX docs/ADDON_GOOGLE_WALLET.md). Every
detail of the contract (URLs, auth, payload, error codes) lives in this module.

The product never signs Wallet passes itself and holds no Google key. Wallet trouble never
blocks a sale, a refund or an entry: failures are saved on the WalletPass row and retried
later by the periodic job.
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

TIMEOUT = 15  # ELEFIX makes up to 2-3 calls to Google per request
STATUS_CACHE_KEY = 'biglietteria:wallet:active'
STATUS_CACHE_SECONDS = 300
# Retry delays after a failure, in minutes
BACKOFF_MINUTES = [1, 5, 15, 60, 180, 720]
# After the add-on says "inactive", check again this late
INACTIVE_RECHECK = timedelta(hours=6)


class WalletUnavailable(Exception):
    """Timeout, network error, 502 google_error, 503 not_configured: try again later."""


class WalletInactive(Exception):
    """Add-on off (GOOGLE_WALLET_ENABLED != 1, or 403 addon_inactive): hide the button."""


class WalletRejected(Exception):
    """400 invalid_payload, 409 ticket_event_mismatch, 401/403 auth: our bug or config.
    Logged on the pass, no automatic retry."""


def _base():
    return (f'{settings.ELEFIX_BASE_URL}/api/v1/wallet/instances/{settings.ELEFIX_INSTANCE_SLUG}/google'
            if settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG else '')


def status_url():
    return settings.GOOGLE_WALLET_STATUS_URL or (f'{_base()}/status/' if _base() else '')


def passes_url():
    url = settings.GOOGLE_WALLET_PASSES_URL or (f'{_base()}/passes/' if _base() else '')
    return url if not url or url.endswith('/') else url + '/'


def is_configured():
    """First filter: nothing is called unless ELEFIX says the add-on is on."""
    return (settings.GOOGLE_WALLET_ENABLED == '1' and bool(settings.ELEFIX_INSTANCE_AUTH_TOKEN)
            and bool(passes_url()))


def _request(method, url, body=None):
    if not is_configured():
        raise WalletInactive('GOOGLE_WALLET_ENABLED != 1')
    try:
        resp = requests.request(method, url, json=body, timeout=TIMEOUT,
                                headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN})
    except requests.RequestException as exc:
        raise WalletUnavailable(str(exc)) from exc
    try:
        data = resp.json()
    except ValueError:
        data = {}
    code = data.get('code') if isinstance(data, dict) else None
    if resp.status_code < 400:
        return data
    detail = f'{resp.status_code} {code or ""} {data.get("errors") or data.get("detail") or ""}'.strip()
    if resp.status_code == 403 and code == 'addon_inactive':
        cache.set(STATUS_CACHE_KEY, False, STATUS_CACHE_SECONDS)
        raise WalletInactive(code)
    if resp.status_code == 404 and code == 'pass_not_found':
        raise PassNotFound(detail)
    if resp.status_code in (400, 401, 403, 404, 409):
        raise WalletRejected(detail)
    raise WalletUnavailable(detail)  # 5xx (google_error, not_configured) and anything else


class PassNotFound(WalletRejected):
    pass


def is_active(use_cache=True):
    """True if the add-on is active. Unknown (ELEFIX down) counts as not active."""
    if not is_configured():
        return False
    if use_cache:
        cached = cache.get(STATUS_CACHE_KEY)
        if cached is not None:
            return cached
    try:
        active = bool(_request('GET', status_url()).get('active'))
    except WalletInactive:
        active = False
    except (WalletUnavailable, WalletRejected) as exc:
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
    # Google downloads it: public https only
    return url if url.startswith('https://') and 'localhost' not in url and '127.0.0.1' not in url else None


def pass_payload(ticket):
    category = ticket.category
    event = category.event
    start, end = event_start(event), event_end(event)
    if start is None:
        raise WalletRejected('evento senza data e ora di inizio')
    payload = {
        'ticket_code': str(ticket.ticket_code),
        'barcode_value': str(ticket.ticket_code),
        'holder_name': ticket.display_holder_name,
        'tier': category.name,
        'price': cents_str(ticket.unit_price_cents) if ticket.order_id else f'{category.price:.2f}',
        'currency': (ticket.order.currency if ticket.order_id else settings.BIGLIETTERIA_CURRENCY).upper(),
        'event': {
            'id': str(event.id),
            'title': event.title,
            'start': start.isoformat(),
            'end': end.isoformat() if end else None,
            'venue_name': event.location,
            'address': event.location,
            'logo_url': _logo_url(event, category),
        },
    }
    if settings.BIGLIETTERIA_WALLET_ISSUER_NAME:
        payload['issuer_name'] = settings.BIGLIETTERIA_WALLET_ISSUER_NAME[:100]
    return payload


def create_pass(ticket):
    """POST the pass (idempotent on ticket_code). Returns {'object_id', 'save_url', 'state'}."""
    return _request('POST', passes_url(), pass_payload(ticket))


def set_state(ticket, state, holder_name=None):
    body = {'state': state}
    if holder_name:
        body['holder_name'] = holder_name
    return _request('PATCH', f'{passes_url()}{ticket.ticket_code}/', body)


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
            wallet_pass.synced_state = data.get('state') or WalletPass.STATE_ACTIVE
        if wallet_pass.synced_state != wallet_pass.desired_state:
            try:
                data = set_state(ticket, wallet_pass.desired_state)
                wallet_pass.synced_state = data.get('state', wallet_pass.desired_state)
            except PassNotFound:
                # ELEFIX forgot it: create again if it must be active, otherwise done
                wallet_pass.object_id = ''
                wallet_pass.save_url = ''
                wallet_pass.synced_state = '' if wallet_pass.desired_state == WalletPass.STATE_ACTIVE else wallet_pass.desired_state
                if wallet_pass.desired_state == WalletPass.STATE_ACTIVE:
                    wallet_pass.save()
                    return sync_pass(wallet_pass)
    except WalletInactive as exc:
        # Add-on off: not an error. A refund in this state does not make the pass INACTIVE on
        # the phone; the door check is ours anyway. Check again much later.
        wallet_pass.last_error = f'add-on non attivo ({exc})'
        wallet_pass.next_attempt_at = timezone.now() + INACTIVE_RECHECK
        wallet_pass.save(update_fields=['last_error', 'next_attempt_at', 'updated_at'])
        return False
    except WalletRejected as exc:
        wallet_pass.rejected = True
        wallet_pass.last_error = f'rifiutato: {exc}'[:1000]
        wallet_pass.save(update_fields=['rejected', 'last_error', 'updated_at'])
        logger.error('Wallet pass for %s refused by the add-on: %s', ticket.ticket_code, exc)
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
    if wallet_pass.rejected:
        raise WalletUnavailable(wallet_pass.last_error)
    sync_pass(wallet_pass)
    if not wallet_pass.save_url:
        if 'add-on non attivo' in wallet_pass.last_error:
            raise WalletInactive('addon_inactive')
        raise WalletUnavailable(wallet_pass.last_error or 'save_url non ancora disponibile')
    return wallet_pass.save_url
