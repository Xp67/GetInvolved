"""Refunds: total or partial, from the organizer API or the Django admin, plus refunds made
directly on the payment dashboard (reported by the webhook).

Flow: (1) lock and record a pending Refund, (2) call the gateway outside the lock,
(3) lock again and apply: tickets refunded, Wallet pass INACTIVE, fiscal title cancelled.
"""
import logging

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from api.models import Ticket

from . import fiscale, pr, wallet
from .models import Order, PaymentRecord, Refund
from .payments import PaymentError, get_gateway
from .services import _lock

logger = logging.getLogger(__name__)


class RefundError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status

    def as_dict(self):
        return {'code': self.code, 'detail': self.message}


REFUNDABLE_ORDER_STATUSES = (Order.STATUS_PAID, Order.STATUS_PARTIALLY_REFUNDED, Order.STATUS_NEEDS_REFUND)


def _pending_cents(payment):
    return payment.refunds.filter(status=Refund.STATUS_PENDING).aggregate(n=Sum('amount_cents'))['n'] or 0


def _cancel_tickets(tickets, status):
    tickets = list(tickets)
    if not tickets:
        return
    Ticket.objects.filter(pk__in=[t.pk for t in tickets]).update(status=status, updated_at=timezone.now())
    for t in tickets:
        t.status = status
        wallet.mark_ticket_changed(t)
    fiscale.get_backend().on_tickets_cancelled(tickets)
    pr.on_tickets_cancelled(tickets)


def _apply(refund):
    """Effects of a refund the gateway accepted. Caller holds the order lock."""
    order = refund.order
    payment = refund.payment
    if payment is not None:
        payment.refunded_cents += refund.amount_cents
        payment.save(update_fields=['refunded_cents'])
    if payment is None or payment.kind == PaymentRecord.KIND_PRIMARY:
        order.refunded_cents += refund.amount_cents
    _cancel_tickets(refund.tickets.all(), Ticket.STATUS_REFUNDED)

    active_left = order.tickets.filter(status__in=Ticket.ACTIVE_STATUSES).exists()
    if order.status == Order.STATUS_NEEDS_REFUND:
        late = order.payments.filter(kind=PaymentRecord.KIND_LATE).first()
        if late and late.refunded_cents >= late.amount_cents:
            order.status = Order.STATUS_REFUNDED
    elif payment is None or payment.kind == PaymentRecord.KIND_PRIMARY:
        if order.refunded_cents >= order.total_cents and not active_left:
            order.status = Order.STATUS_REFUNDED
        elif order.refunded_cents > 0 or order.tickets.filter(status=Ticket.STATUS_REFUNDED).exists():
            order.status = Order.STATUS_PARTIALLY_REFUNDED
    order.save()


def refund_order(order, user, ticket_codes=None, amount_cents=None, reason=''):
    """Refund an order.

    - no tickets, no amount: everything still refundable, all tickets cancelled;
    - tickets: those tickets cancelled, amount = what was paid for them unless given;
    - amount only: money back, tickets stay valid (e.g. a goodwill gesture).
    """
    with transaction.atomic():
        order = _lock(order.pk)
        if order.status not in REFUNDABLE_ORDER_STATUSES:
            raise RefundError('not_refundable', f'Ordine non rimborsabile (stato: {order.get_status_display()}).', status=409)

        if order.status == Order.STATUS_NEEDS_REFUND:
            payment = order.payments.filter(kind=PaymentRecord.KIND_LATE).first()
            tickets = []
        else:
            payment = order.payments.filter(kind=PaymentRecord.KIND_PRIMARY).first()
            if ticket_codes:
                tickets = list(order.tickets.filter(ticket_code__in=ticket_codes))
                if len(tickets) != len(set(str(c) for c in ticket_codes)):
                    raise RefundError('ticket_not_in_order', 'Uno o più biglietti non appartengono all\'ordine.')
                if any(t.status == Ticket.STATUS_REFUNDED for t in tickets):
                    raise RefundError('ticket_already_refunded', 'Uno o più biglietti sono già rimborsati.', status=409)
            elif amount_cents is None:
                tickets = list(order.tickets.exclude(status=Ticket.STATUS_REFUNDED))
            else:
                tickets = []

        if payment is None:
            raise RefundError('no_payment', 'Nessun pagamento registrato per l\'ordine.', status=409)
        available = payment.amount_cents - payment.refunded_cents - _pending_cents(payment)
        if amount_cents is None:
            amount_cents = sum(t.unit_price_cents for t in tickets) if ticket_codes else available
        amount_cents = int(amount_cents)
        if amount_cents < 0 or amount_cents > available:
            raise RefundError('invalid_amount', f'Importo non valido: rimborsabili {available / 100:.2f}.')
        if amount_cents == 0 and not tickets:
            raise RefundError('nothing_to_refund', 'Niente da rimborsare.', status=409)

        refund = Refund.objects.create(order=order, payment=payment, amount_cents=amount_cents,
                                       reason=reason[:255], created_by=user)
        refund.tickets.set(tickets)

    return _execute(refund)


def refund_payment_record(payment, user, reason='Pagamento doppio'):
    """Refund a duplicate (or late) payment in full. The order's tickets are not touched."""
    with transaction.atomic():
        order = _lock(payment.order_id)
        payment = PaymentRecord.objects.get(pk=payment.pk)
        if payment.kind == PaymentRecord.KIND_PRIMARY:
            raise RefundError('primary_payment', 'Per il pagamento principale usa il rimborso dell\'ordine.')
        available = payment.amount_cents - payment.refunded_cents - _pending_cents(payment)
        if available <= 0:
            raise RefundError('nothing_to_refund', 'Già rimborsato.', status=409)
        refund = Refund.objects.create(order=order, payment=payment, amount_cents=available,
                                       reason=reason[:255], created_by=user)
    return _execute(refund)


def _execute(refund):
    order = refund.order
    if refund.amount_cents == 0 or order.payment_provider == Order.PROVIDER_FREE:
        result_status, provider_id, error = 'succeeded', '', ''
    else:
        try:
            result = get_gateway(order.payment_provider).refund(
                refund.payment.payment_intent_id, refund.amount_cents, idempotency_key=f'refund:{refund.pk}',
            )
            result_status, provider_id, error = result.status, result.refund_id, ''
        except PaymentError as exc:
            logger.warning('Refund %s failed: %s', refund.pk, exc)
            result_status, provider_id, error = 'failed', '', str(exc)

    with transaction.atomic():
        _lock(order.pk)
        refund = Refund.objects.select_related('order', 'payment').get(pk=refund.pk)
        refund.provider_refund_id = provider_id
        refund.error = error[:2000]
        if result_status == 'failed':
            refund.status = Refund.STATUS_FAILED
            refund.save()
        else:
            # 'pending' on Stripe (some payment methods) almost always completes: applied now
            refund.status = Refund.STATUS_SUCCEEDED
            refund.completed_at = timezone.now()
            refund.save()
            refund.order = Order.objects.get(pk=order.pk)
            _apply(refund)
    if refund.status == Refund.STATUS_FAILED:
        raise RefundError('gateway_error', 'Il rimborso non è andato a buon fine sul gateway di pagamento.', status=502)
    return refund


def apply_gateway_refund(payment_intent_id, refunded_total_cents):
    """The payment dashboard reports how much of a payment is refunded in total.

    Adds the part we don't know about yet (made outside our API). A full refund cancels
    all tickets; a partial one only updates the amounts (we can't know which tickets).
    """
    payment = PaymentRecord.objects.filter(payment_intent_id=payment_intent_id).first()
    if payment is None:
        return None
    with transaction.atomic():
        order = _lock(payment.order_id)
        payment = PaymentRecord.objects.get(pk=payment.pk)
        unknown = refunded_total_cents - payment.refunded_cents - _pending_cents(payment)
        if unknown <= 0:
            return None
        refund = Refund.objects.create(order=order, payment=payment, amount_cents=unknown,
                                       source=Refund.SOURCE_GATEWAY, status=Refund.STATUS_SUCCEEDED,
                                       reason='Rimborso fatto dalla dashboard di pagamento',
                                       completed_at=timezone.now())
        if payment.kind == PaymentRecord.KIND_PRIMARY and refunded_total_cents >= payment.amount_cents:
            refund.tickets.set(order.tickets.exclude(status=Ticket.STATUS_REFUNDED))
        refund.order = order
        _apply(refund)
        return refund


def void_ticket(ticket, user, reason=''):
    """Cancel a ticket without refunding it (e.g. a complimentary ticket withdrawn)."""
    with transaction.atomic():
        if ticket.order_id:
            _lock(ticket.order_id)
        ticket = Ticket.objects.select_for_update().get(pk=ticket.pk)
        if ticket.status not in Ticket.ACTIVE_STATUSES:
            raise RefundError('not_active', 'Il biglietto non è valido.', status=409)
        _cancel_tickets([ticket], Ticket.STATUS_VOID)
        ticket.refresh_from_db()
    logger.info('Ticket %s voided by %s: %s', ticket.ticket_code, user, reason)
    return ticket
