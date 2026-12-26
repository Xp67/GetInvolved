"""Fiscal title (SIAE "titolo di accesso"), kept apart from everything else.

Our ticket (unique QR) is always valid on its own: nothing in this module can block a
sale, a ticket or an entry. TITOLO_FISCALE_MODE chooses the implementation:

- `registratore` (plan B, default): the receipt is printed with the physical register at
  the door; the scanner marks the ticket "titolo battuto" with time and operator.
- `provider` (plan A): a certified provider issues the title by API after payment. The
  client below is a stub until the provider is chosen (deadline: March 2027).
"""
import logging
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import FiscalTitle

logger = logging.getLogger(__name__)

BACKOFF_MINUTES = [1, 5, 15, 60, 180, 720]


class FiscalError(Exception):
    pass


class AlreadyPrinted(FiscalError):
    def __init__(self, title):
        super().__init__('Titolo già battuto')
        self.title = title


class FiscalBackend:
    """Interface. Every method must be safe to call more than once."""
    mode = ''

    def on_tickets_issued(self, tickets):
        """Called inside the transaction that issues the tickets (order paid)."""
        raise NotImplementedError

    def on_tickets_cancelled(self, tickets):
        """Called when tickets are refunded or voided."""
        raise NotImplementedError

    def process_pending(self, limit=50):
        """Periodic job: talk to the outside world, if any. Returns how many were handled."""
        return 0

    def mark_printed(self, ticket, operator):
        """Receipt printed at the door. Allowed in both modes, as a fallback for plan A."""
        with transaction.atomic():
            title, _ = FiscalTitle.objects.select_for_update().get_or_create(
                ticket=ticket, defaults={'mode': FiscalTitle.MODE_REGISTRATORE, 'status': FiscalTitle.STATUS_TO_PRINT},
            )
            if title.status == FiscalTitle.STATUS_PRINTED:
                raise AlreadyPrinted(title)
            if title.status == FiscalTitle.STATUS_CANCELLED:
                raise FiscalError('Titolo annullato: il biglietto è stato rimborsato o annullato')
            title.status = FiscalTitle.STATUS_PRINTED
            title.printed_at = timezone.now()
            title.printed_by = operator
            title.save()
        return title


class RegistratoreBackend(FiscalBackend):
    mode = FiscalTitle.MODE_REGISTRATORE

    def on_tickets_issued(self, tickets):
        for ticket in tickets:
            FiscalTitle.objects.get_or_create(
                ticket=ticket, defaults={'mode': self.mode, 'status': FiscalTitle.STATUS_TO_PRINT},
            )

    def on_tickets_cancelled(self, tickets):
        # A receipt already printed stays printed: the refund is handled at the register
        FiscalTitle.objects.filter(ticket__in=tickets, status=FiscalTitle.STATUS_TO_PRINT).update(
            status=FiscalTitle.STATUS_CANCELLED, updated_at=timezone.now(),
        )


class ProviderClient:
    """Certified ticketing provider. STUB: replace the three methods when the provider is chosen.

    Each method raises FiscalError on failure (network, 5xx, refusal): the caller retries.
    """

    def __init__(self):
        self.url = settings.TITOLO_FISCALE_PROVIDER_URL
        self.api_key = settings.TITOLO_FISCALE_PROVIDER_API_KEY

    def issue(self, ticket):
        """Ask the provider for the title. Returns {'id': ..., 'status': ..., 'data': {...}}.

        TODO (piano A): real API call. Expected data: provider title id, fiscal seal
        ("sigillo"), progressive number, the provider's own QR/barcode if the ticket has to
        be swapped with theirs (README "il nostro biglietto si cambia con quello emesso dal
        provider"). Use ticket.ticket_code as the idempotency key.
        """
        if not self.url or not self.api_key:
            raise FiscalError('Provider del titolo fiscale non configurato')
        raise FiscalError('Provider del titolo fiscale non ancora implementato')

    def cancel(self, provider_id):
        """TODO (piano A): annul a title after a refund."""
        raise FiscalError('Annullo presso il provider non ancora implementato')


class ProviderBackend(FiscalBackend):
    mode = FiscalTitle.MODE_PROVIDER

    def __init__(self, client=None):
        self.client = client or ProviderClient()

    def on_tickets_issued(self, tickets):
        # No network here: we are inside the payment transaction. The job asks the provider.
        for ticket in tickets:
            FiscalTitle.objects.get_or_create(
                ticket=ticket, defaults={'mode': self.mode, 'status': FiscalTitle.STATUS_PENDING},
            )

    def on_tickets_cancelled(self, tickets):
        now = timezone.now()
        FiscalTitle.objects.filter(
            ticket__in=tickets, status__in=[FiscalTitle.STATUS_PENDING, FiscalTitle.STATUS_ERROR, FiscalTitle.STATUS_TO_PRINT],
        ).update(status=FiscalTitle.STATUS_CANCELLED, updated_at=now)
        # Titles already issued must be annulled at the provider: left to the job
        for title in FiscalTitle.objects.filter(ticket__in=tickets, status=FiscalTitle.STATUS_ISSUED):
            title.provider_data = {**title.provider_data, 'cancel_requested_at': now.isoformat()}
            title.next_attempt_at = now
            title.save(update_fields=['provider_data', 'next_attempt_at', 'updated_at'])

    def _fail(self, title, exc):
        title.attempts += 1
        delay = BACKOFF_MINUTES[min(title.attempts - 1, len(BACKOFF_MINUTES) - 1)]
        title.status = FiscalTitle.STATUS_ERROR
        title.last_error = str(exc)[:1000]
        title.next_attempt_at = timezone.now() + timedelta(minutes=delay)
        title.save(update_fields=['attempts', 'status', 'last_error', 'next_attempt_at', 'updated_at'])

    def request_title(self, title):
        try:
            result = self.client.issue(title.ticket)
        except FiscalError as exc:
            logger.warning('Fiscal title for %s not issued: %s', title.ticket.ticket_code, exc)
            self._fail(title, exc)
            return False
        title.provider_id = str(result.get('id', ''))
        title.provider_status = str(result.get('status', ''))
        title.provider_data = result.get('data') or {}
        title.status = FiscalTitle.STATUS_ISSUED
        title.issued_at = timezone.now()
        title.last_error = ''
        title.save()
        return True

    def process_pending(self, limit=50):
        due = FiscalTitle.objects.filter(
            mode=self.mode, status__in=[FiscalTitle.STATUS_PENDING, FiscalTitle.STATUS_ERROR],
            next_attempt_at__lte=timezone.now(),
        ).select_related('ticket__category__event', 'ticket__order')[:limit]
        handled = 0
        for title in due:
            self.request_title(title)
            handled += 1
        return handled


def get_backend():
    mode = (getattr(settings, 'TITOLO_FISCALE_MODE', '') or FiscalTitle.MODE_REGISTRATORE).lower()
    if mode == FiscalTitle.MODE_PROVIDER:
        return ProviderBackend()
    return RegistratoreBackend()
