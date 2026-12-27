"""Email outbox: rows written next to the event that causes them (in the same
transaction), sent later by `manage.py send_outbox`. Nothing is sent from a webhook.

Delivery: Django's EMAIL_BACKEND. On ELEFIX that is the product's ElefixEmailBackend (mailer
broker, PRODUCT_INTEGRATION_GUIDE §22); without it and with ELEFIX_EMAIL_ENABLED=1 this module
calls the broker itself; otherwise SMTP from env, console when EMAIL_HOST is empty.

ELEFIX allows 30 emails per minute and 1000 per day per instance: each round sends at most
BIGLIETTERIA_EMAIL_PER_MINUTE (25) per rolling minute and BIGLIETTERIA_EMAIL_PER_DAY per 24
hours; the rest waits in the queue. 429 and 5xx are retried with backoff.
"""
import base64
import html
import logging
from dataclasses import dataclass, field
from datetime import timedelta

import requests
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db.models import Q
from django.utils import timezone

from api.services.ticket_pdf import generate_tickets_pdf

from . import links, wallet
from .models import Order, OutboxEmail
from .utils import euro

logger = logging.getLogger(__name__)

LOCK_MINUTES = 5
ELEFIX_TIMEOUT = 20
# Delay before attempt n+1, in minutes: 1, 4, 16, 64, 256, then capped at 6 hours
BACKOFF_BASE_MINUTES = 1
BACKOFF_FACTOR = 4
BACKOFF_CAP_MINUTES = 360


class RetryableEmailError(Exception):
    def __init__(self, message, retry_after_seconds=None):
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


class PermanentEmailError(Exception):
    pass


@dataclass
class Message:
    to: str
    subject: str
    text: str
    html: str
    attachments: list = field(default_factory=list)  # [(filename, bytes, content_type)]
    # Categoria del broker ELEFIX; vuota = BIGLIETTERIA_EMAIL_CATEGORY
    category: str = ''


# --- Enqueue --------------------------------------------------------------------

def enqueue_order_tickets(order):
    return OutboxEmail.objects.create(kind=OutboxEmail.KIND_ORDER_TICKETS, to=order.buyer_email, order=order)


def enqueue_order_no_capacity(order):
    return OutboxEmail.objects.create(kind=OutboxEmail.KIND_ORDER_NO_CAPACITY, to=order.buyer_email, order=order)


def enqueue_password_reset(to):
    # In coda solo l'indirizzo: il link (token in chiaro) nasce all'invio, build_password_reset.
    return OutboxEmail.objects.create(kind=OutboxEmail.KIND_PASSWORD_RESET, to=to)


# --- Build ----------------------------------------------------------------------

def _tickets_for_email(order):
    from api.models import Ticket
    return list(order.tickets.filter(status__in=Ticket.ACTIVE_STATUSES)
                .select_related('category__event', 'owner', 'order').order_by('id'))


def build_order_tickets(email):
    order = email.order
    event = order.event
    tickets = _tickets_for_email(order)
    if not tickets:
        raise PermanentEmailError('Nessun biglietto valido nell\'ordine')
    n = len(tickets)
    wallet_on = wallet.is_active()
    order_url = links.order_page_url(order)
    pdf_url = links.order_pdf_url(order)

    lines_text, lines_html = [], []
    for t in tickets:
        line = f'- {t.display_holder_name} · {t.category.name}'
        item = f'<li><strong>{html.escape(t.display_holder_name)}</strong> · {html.escape(t.category.name)}'
        if wallet_on:
            url = links.wallet_url(t)
            line += f'\n  Aggiungi a Google Wallet: {url}'
            item += f' · <a href="{html.escape(url)}">Aggiungi a Google Wallet</a>'
        lines_text.append(line)
        lines_html.append(item + '</li>')

    what = 'il tuo biglietto' if n == 1 else f'i tuoi {n} biglietti'
    door = order.is_door_booking
    if door:
        what = f'la tua prenotazione ({n} {"biglietto" if n == 1 else "biglietti"})'
    pay_text = f'Da pagare all\'ingresso: {euro(order.total_cents)}.\n' if door else ''
    pay_html = f'<p><strong>Da pagare all\'ingresso: {euro(order.total_cents)}.</strong></p>' if door else ''
    subject = f'I tuoi biglietti · {event.title}'
    text = (
        f'Ciao!\n\nEcco {what} per {event.title} (ordine {order.reference}, totale {euro(order.total_cents)}).\n\n'
        + '\n'.join(lines_text)
        + f'\n\nLi trovi in allegato in PDF. Puoi scaricarli di nuovo da qui:\n{pdf_url}\n'
        f'oppure rivederli sul sito: {order_url}\n\n'
        'All\'ingresso mostra il QR dal telefono o stampato. Ogni QR vale per un solo ingresso.\n'
        + pay_text
    )
    body = (
        f'<p>Ciao!</p><p>Ecco {what} per <strong>{html.escape(event.title)}</strong> '
        f'(ordine {order.reference}, totale {euro(order.total_cents)}).</p>'
        f'<ul>{"".join(lines_html)}</ul>'
        f'<p>Li trovi in allegato in PDF. <a href="{html.escape(pdf_url)}">Scarica di nuovo il PDF</a> · '
        f'<a href="{html.escape(order_url)}">Rivedi l\'ordine sul sito</a></p>'
        '<p>All\'ingresso mostra il QR dal telefono o stampato. Ogni QR vale per un solo ingresso.</p>'
        + pay_html
    )
    pdf = generate_tickets_pdf(tickets).getvalue()
    return Message(to=email.to, subject=subject, text=text, html=body,
                   attachments=[(f'biglietti-{order.reference}.pdf', pdf, 'application/pdf')])


def build_order_no_capacity(email):
    order = email.order
    title = order.event.title
    text = (
        f'Ciao,\n\nil pagamento dell\'ordine {order.reference} per {title} ci è arrivato quando la '
        'prenotazione dei posti era già scaduta e i biglietti erano esauriti.\n'
        f'Non ti abbiamo emesso biglietti: ti rimborseremo l\'intero importo ({euro(order.total_cents)}) '
        'sulla stessa carta. Scusaci per il disguido.\n'
    )
    return Message(to=email.to, subject=f'Ordine {order.reference}: posti esauriti, ti rimborsiamo',
                   text=text, html='<p>' + html.escape(text).replace('\n', '<br>') + '</p>')


def build_password_reset(email):
    from api.account_tokens import build_password_reset_email
    content = build_password_reset_email(email.to)
    if content is None:
        raise PermanentEmailError('Account non più attivo')
    # Email di servizio: sempre categoria account (guida ELEFIX §22.1), mai a pagamento.
    return Message(category='account', **content)


BUILDERS = {
    OutboxEmail.KIND_ORDER_TICKETS: build_order_tickets,
    OutboxEmail.KIND_ORDER_NO_CAPACITY: build_order_no_capacity,
    OutboxEmail.KIND_PASSWORD_RESET: build_password_reset,
}


# --- Deliver --------------------------------------------------------------------

def _staging_blocked(address):
    if settings.ELEFIX_ENVIRONMENT != 'staging':
        return False
    address = address.lower()
    return not (address in settings.STAGING_EMAIL_ALLOWLIST or address.endswith('@example.test'))


def send_via_elefix(message):
    url = f'{settings.ELEFIX_BASE_URL}/api/v1/mailer/instances/{settings.ELEFIX_INSTANCE_SLUG}/send/'
    body = {
        'to': message.to,
        'subject': message.subject,
        'html': message.html,
        'text': message.text,
        'category': message.category or settings.BIGLIETTERIA_EMAIL_CATEGORY,
        'attachments': [
            {'filename': name, 'content_type': ctype, 'content_base64': base64.b64encode(data).decode()}
            for name, data, ctype in message.attachments
        ],
    }
    if settings.BIGLIETTERIA_EMAIL_FROM_NAME:
        body['from_name'] = settings.BIGLIETTERIA_EMAIL_FROM_NAME
    if settings.BIGLIETTERIA_EMAIL_REPLY_TO:
        body['reply_to'] = settings.BIGLIETTERIA_EMAIL_REPLY_TO
    try:
        resp = requests.post(url, json=body, timeout=ELEFIX_TIMEOUT,
                             headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN})
    except requests.RequestException as exc:
        raise RetryableEmailError(f'ELEFIX irraggiungibile: {exc}') from exc
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if resp.status_code == 200:
        return data.get('message_id', '')
    code = data.get('code', '')
    if resp.status_code == 429:
        raise RetryableEmailError('rate_limited', retry_after_seconds=data.get('retry_after_seconds'))
    if resp.status_code in (402, 403):
        # Quota or add-on (only for category=notification): retry later, it may come back
        raise RetryableEmailError(f'{resp.status_code} {code}', retry_after_seconds=3600)
    if resp.status_code >= 500:
        raise RetryableEmailError(f'{resp.status_code} {code}')
    raise PermanentEmailError(f'{resp.status_code} {code} {data.get("detail", "")}'.strip())


PERMANENT_BROKER_CODES = {
    'invalid_recipient', 'invalid_category', 'missing_subject', 'missing_body',
    'too_many_recipients', 'invalid_attachment', 'attachment_too_large',
}


def send_via_django(message):
    mail = EmailMultiAlternatives(
        subject=message.subject, body=message.text, from_email=settings.DEFAULT_FROM_EMAIL, to=[message.to],
        reply_to=[settings.BIGLIETTERIA_EMAIL_REPLY_TO] if settings.BIGLIETTERIA_EMAIL_REPLY_TO else None,
    )
    mail.attach_alternative(message.html, 'text/html')
    for name, data, ctype in message.attachments:
        mail.attach(name, data, ctype)
    if (message.category or settings.BIGLIETTERIA_EMAIL_CATEGORY) == 'notification':
        mail.extra_headers['X-Elefix-Email-Category'] = 'notification'
    try:
        mail.send()
    except Exception as exc:
        # SMTP errors are all worth a retry; the ELEFIX backend's error carries the broker code
        code = getattr(exc, 'code', None)
        if code in PERMANENT_BROKER_CODES:
            raise PermanentEmailError(f'{code}: {exc}') from exc
        raise RetryableEmailError(f'{type(exc).__name__}: {exc}',
                                  retry_after_seconds=getattr(exc, 'retry_after_seconds', None)
                                  or (3600 if code in ('addon_required', 'quota_exhausted') else None)) from exc
    return ''


def deliver(message):
    backend = getattr(settings, 'EMAIL_BACKEND', '') or ''
    if 'Elefix' not in backend and settings.ELEFIX_EMAIL_ENABLED and settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG:
        return send_via_elefix(message)
    return send_via_django(message)


# --- Process --------------------------------------------------------------------

def _backoff(attempts, retry_after_seconds=None):
    minutes = min(BACKOFF_BASE_MINUTES * BACKOFF_FACTOR ** max(attempts - 1, 0), BACKOFF_CAP_MINUTES)
    seconds = minutes * 60
    if retry_after_seconds:
        seconds = max(seconds, int(retry_after_seconds))
    return timedelta(seconds=seconds)


def _claim(email_id, now):
    """Take a row for this worker. A conditional UPDATE: two workers can't both win."""
    return OutboxEmail.objects.filter(pk=email_id).filter(
        Q(status=OutboxEmail.STATUS_PENDING, next_attempt_at__lte=now)
        | Q(status=OutboxEmail.STATUS_SENDING, locked_until__lt=now)
    ).update(status=OutboxEmail.STATUS_SENDING, locked_until=now + timedelta(minutes=LOCK_MINUTES)) == 1


def _log_error(email, error):
    email.last_error = str(error)[:2000]
    email.error_log = (email.error_log or [])[-19:] + [{'at': timezone.now().isoformat(), 'error': str(error)[:500]}]


def send_one(email):
    email.attempts += 1
    email.last_attempt_at = timezone.now()
    try:
        if _staging_blocked(email.to):
            email.status = OutboxEmail.STATUS_SKIPPED
            email.last_error = 'staging: indirizzo non in STAGING_EMAIL_ALLOWLIST'
            logger.info('staging: email %s not sent', email.pk)
        else:
            message = BUILDERS[email.kind](email)
            email.provider_message_id = deliver(message) or ''
            email.status = OutboxEmail.STATUS_SENT
            email.sent_at = timezone.now()
            email.last_error = ''
    except PermanentEmailError as exc:
        _log_error(email, exc)
        email.status = OutboxEmail.STATUS_FAILED
        logger.error('Email %s failed for good: %s', email.pk, exc)
    except Exception as exc:  # RetryableEmailError and anything unexpected while building
        _log_error(email, exc)
        if email.attempts >= settings.BIGLIETTERIA_EMAIL_MAX_ATTEMPTS:
            email.status = OutboxEmail.STATUS_FAILED
            logger.error('Email %s failed after %s attempts: %s', email.pk, email.attempts, exc)
        else:
            email.status = OutboxEmail.STATUS_PENDING
            email.next_attempt_at = timezone.now() + _backoff(email.attempts, getattr(exc, 'retry_after_seconds', None))
            logger.warning('Email %s attempt %s failed, retry at %s: %s', email.pk, email.attempts, email.next_attempt_at, exc)
    email.locked_until = None
    email.save()
    return email.status


def send_budget(now=None):
    """How many emails may go out now without passing the ELEFIX rate limits."""
    now = now or timezone.now()
    last_minute = OutboxEmail.objects.filter(last_attempt_at__gte=now - timedelta(seconds=60)).count()
    last_day = OutboxEmail.objects.filter(sent_at__gte=now - timedelta(days=1)).count()
    return max(0, min(settings.BIGLIETTERIA_EMAIL_PER_MINUTE - last_minute,
                      settings.BIGLIETTERIA_EMAIL_PER_DAY - last_day))


def process_outbox(batch=25):
    """Send what is due, within the rate limits. Returns {status: count}."""
    now = timezone.now()
    batch = min(batch, send_budget(now))
    if batch <= 0:
        return {}
    candidates = OutboxEmail.objects.filter(
        Q(status=OutboxEmail.STATUS_PENDING, next_attempt_at__lte=now)
        | Q(status=OutboxEmail.STATUS_SENDING, locked_until__lt=now)
    ).order_by('next_attempt_at').values_list('pk', flat=True)[:batch]
    counts = {}
    for pk in list(candidates):
        if not _claim(pk, now):
            continue
        email = OutboxEmail.objects.select_related('order__event', 'order__buyer').get(pk=pk)
        status = send_one(email)
        counts[status] = counts.get(status, 0) + 1
    return counts


def resend_order_tickets(order):
    """Queue a fresh copy of the tickets email (admin action, organizer API)."""
    if order.status not in (Order.STATUS_PAID, Order.STATUS_PARTIALLY_REFUNDED):
        raise PermanentEmailError('L\'ordine non ha biglietti validi')
    return enqueue_order_tickets(order)
