"""Orders: creation with seat reservation, payment confirmation (ticket issuing), expiry.

Locking rule, to avoid deadlocks: always lock the Event row first, then the Order row.
Every sale and every ticket issue for an event goes through the Event row lock, so two
buyers can't take the last seats together (on PostgreSQL; SQLite serialises writers).
"""
import logging
from dataclasses import dataclass, field
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from api.models import Event, Ticket

from . import availability, booking, fiscale, outbox, pr, wallet
from .models import Order, OrderLine, PaymentRecord
from .utils import to_cents

logger = logging.getLogger(__name__)

MAX_NAME_LENGTH = 120


class CheckoutError(Exception):
    def __init__(self, code, message, status=400, **extra):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.extra = extra

    def as_dict(self):
        return {'code': self.code, 'detail': self.message, **self.extra}


@dataclass
class ItemRequest:
    category_id: int
    quantity: int
    holder_names: list = field(default_factory=list)


def _clean_names(names, quantity, category):
    names = [str(n or '').strip() for n in (names or [])]
    if len(names) != quantity or any(not n for n in names):
        raise CheckoutError('holder_names_required',
                            f'Serve il nome del titolare per ognuno dei {quantity} biglietti "{category.name}".',
                            category=category.id)
    if any(len(n) > MAX_NAME_LENGTH for n in names):
        raise CheckoutError('holder_name_too_long', f'Nome troppo lungo (massimo {MAX_NAME_LENGTH} caratteri).')
    return names


def _check_items(event, items, exclude_order=None):
    """Validate the requested items against what is on sale now. Raises CheckoutError."""
    categories = {c.id: c for c in event.ticket_categories.all()}
    by_category = {}
    for item in items:
        category = categories.get(item.category_id)
        if category is None:
            raise CheckoutError('category_not_found', 'Tipo di biglietto non trovato per questo evento.', status=404)
        if item.quantity < 1:
            raise CheckoutError('invalid_quantity', 'Quantità non valida.')
        by_category[category.id] = by_category.get(category.id, 0) + item.quantity

    total_qty = sum(by_category.values())
    if total_qty > event.max_tickets_per_order:
        raise CheckoutError('max_per_order', f'Massimo {event.max_tickets_per_order} biglietti per ordine.',
                            max_per_order=event.max_tickets_per_order)

    for category_id, qty in by_category.items():
        category = categories[category_id]
        if category.tier_group:
            group = [c for c in categories.values() if c.tier_group == category.tier_group]
            current = availability.current_tier(group, exclude_order=exclude_order)
            if current is None:
                raise CheckoutError('sold_out', f'"{category.name}": esauriti.', status=409, category=category.id, available=0)
            if current.id != category.id:
                raise CheckoutError(
                    'tier_changed', f'"{category.name}" non è più in vendita: ora c\'è "{current.name}".', status=409,
                    category=category.id, current_category={'id': current.id, 'name': current.name,
                                                            'price_cents': to_cents(current.price)},
                )
        else:
            window = availability.sale_window_state(category)
            if window != 'open':
                raise CheckoutError('not_on_sale', f'"{category.name}" non è in vendita ora.', status=409,
                                    category=category.id, sale_state=window)
        left = availability.category_remaining(category, exclude_order=exclude_order)
        if qty > left:
            raise CheckoutError('not_enough_left', f'"{category.name}": ne restano {left}.' if left else f'"{category.name}": esauriti.',
                                status=409, category=category.id, available=left)

    capacity_left = availability.event_remaining(event, exclude_order=exclude_order)
    if capacity_left is not None and total_qty > capacity_left:
        raise CheckoutError('capacity_reached', f'Capienza raggiunta: restano {capacity_left} posti.' if capacity_left else 'Evento al completo.',
                            status=409, available=capacity_left)
    return categories


def _allocate_discount(prices, discount, eligible=None):
    """Spread a discount over ticket prices proportionally; returns the paid price per ticket.

    `eligible`: indexes of the tickets that share the discount (None = all), e.g. a PR
    discount valid only on some price bands.
    """
    if eligible is not None:
        eligible = [i for i in eligible if prices[i] > 0]
        if sum(prices[i] for i in eligible) >= (discount or 0) > 0:
            part = _allocate_discount([prices[i] for i in eligible], discount)
            paid = list(prices)
            for i, price in zip(eligible, part):
                paid[i] = price
            return paid
    total = sum(prices)
    if not discount or not total:
        return list(prices)
    shares = [discount * p // total for p in prices]
    rest = discount - sum(shares)
    for i in sorted(range(len(prices)), key=lambda i: -prices[i]):
        if rest <= 0:
            break
        if shares[i] < prices[i]:
            shares[i] += 1
            rest -= 1
    return [p - s for p, s in zip(prices, shares)]


def _request_fingerprint(event_id, lines, codice_pr):
    """What identifies a checkout request: event, (category, quantity, names) per line, PR code."""
    norm = sorted((int(c), int(q), tuple(str(n or '').strip() for n in (names or []))) for c, q, names in lines)
    return int(event_id), norm, (codice_pr or '').strip().upper()


def _same_request_or_error(order, event_id, items, codice_pr):
    """The order made with this idempotency key, if the request is the same one; else 409."""
    try:
        asked = _request_fingerprint(event_id, [(i.category_id, i.quantity, i.holder_names) for i in items], codice_pr)
    except (TypeError, ValueError):
        asked = None
    made = _request_fingerprint(order.event_id, [(l.category_id, l.quantity, l.holder_names)
                                                 for l in order.lines.all()], order.codice_pr)
    if asked != made:
        raise CheckoutError('idempotency_mismatch',
                            'Questa richiesta non corrisponde al tentativo precedente: riprova con una chiave nuova.',
                            status=409, order_id=str(order.public_id))
    return order


def create_order(buyer, event_id, items, idempotency_key, codice_pr='', metodo='carta'):
    """Create a pending order holding the seats, or return the one already made with this key.

    Returns (order, created). Free orders (total 0) are issued at once.
    `metodo='bonifico'`: the seats are held for the days set in the bonifici app and the
    order is paid by bank transfer (app bonifici).
    """
    idempotency_key = (idempotency_key or '').strip()[:80]
    if not idempotency_key:
        raise CheckoutError('idempotency_key_required', 'Manca idempotency_key.')
    existing = Order.objects.filter(buyer=buyer, idempotency_key=idempotency_key).first()
    if existing:
        return _same_request_or_error(existing, event_id, items, codice_pr), False

    try:
        with transaction.atomic():
            try:
                event = Event.objects.select_for_update().get(pk=event_id)
            except Event.DoesNotExist:
                raise CheckoutError('event_not_found', 'Evento non trovato.', status=404)
            if event.status != 'PUBLISHED':
                raise CheckoutError('sales_closed', 'Le vendite per questo evento non sono aperte.', status=409)

            # One account must not hold the seats of a whole price band with many unpaid
            # orders (each one reserves for BIGLIETTERIA_RESERVATION_MINUTES). Under the event
            # lock, so two checkouts at once count each other.
            limit = settings.BIGLIETTERIA_MAX_PENDING_ORDERS
            if limit:
                pending = Order.objects.filter(buyer=buyer, event=event, status=Order.STATUS_PENDING,
                                               expires_at__gt=timezone.now())
                if pending.count() >= limit:
                    raise CheckoutError(
                        'too_many_pending',
                        'Hai già un ordine in attesa di pagamento per questo evento: completalo o annullalo.',
                        status=409, pending_orders=[str(o.public_id) for o in pending.order_by('-created_at')[:5]],
                    )

            categories = _check_items(event, items)
            lines = []
            for item in items:
                category = categories[item.category_id]
                names = _clean_names(item.holder_names, item.quantity, category)
                lines.append((category, item.quantity, names))
            door = _payment_mode(buyer, event, lines) == 'door'

            subtotal = sum(to_cents(c.price) * q for c, q, _ in lines)
            discount, pr_reference, codice_pr = 0, '', (codice_pr or '').strip()
            if codice_pr:
                result = pr.resolve(codice_pr, event, subtotal_cents=subtotal, buyer=buyer,
                                    lines=[(c, q) for c, q, _ in lines])
                if not result.valid:
                    raise CheckoutError('codice_pr_invalid', result.message or 'Codice PR non valido.',
                                        reason=getattr(result, 'reason', '') or 'not_found')
                discount, pr_reference = result.discount_cents, result.reference

            now = timezone.now()
            hold = timedelta(minutes=settings.BIGLIETTERIA_RESERVATION_MINUTES)
            provider = Order.PROVIDER_STRIPE
            # --- add-on documenti: bonifico (non per le fasce "paga all'ingresso") ---
            if metodo == 'bonifico' and not door and subtotal - discount > 0:
                from bonifici.services import durata_prenotazione
                hold = durata_prenotazione()
                if hold is None:
                    raise CheckoutError('bonifico_non_disponibile', 'Il pagamento con bonifico non è attivo.', status=409)
                provider = Order.PROVIDER_BONIFICO
            # --- fine add-on documenti ---
            order = Order.objects.create(
                buyer=buyer, buyer_email=buyer.email, event=event, idempotency_key=idempotency_key,
                currency=settings.BIGLIETTERIA_CURRENCY, subtotal_cents=subtotal, discount_cents=discount,
                total_cents=subtotal - discount, codice_pr=codice_pr, pr_reference=pr_reference,
                expires_at=now + hold, payment_provider=provider,
            )
            for category, qty, names in lines:
                OrderLine.objects.create(order=order, category=category, quantity=qty,
                                         unit_price_cents=to_cents(category.price), holder_names=names)
            if order.total_cents == 0:
                order.payment_provider = Order.PROVIDER_FREE
                order.save(update_fields=['payment_provider'])
                _issue(order, payment_intent_id=f'free:{order.public_id}', amount_cents=0,
                       provider=Order.PROVIDER_FREE)
            elif door:
                # Abbonamento Booking: biglietti subito, si paga all'ingresso (booking.py)
                order.payment_provider = Order.PROVIDER_DOOR
                order.save(update_fields=['payment_provider'])
                _issue(order, payment_intent_id='', amount_cents=0, provider=Order.PROVIDER_DOOR, booked=True)
    except IntegrityError:
        # Same idempotency key sent twice at the same moment
        existing = Order.objects.filter(buyer=buyer, idempotency_key=idempotency_key).first()
        if existing:
            return _same_request_or_error(existing, event_id, items, codice_pr), False
        raise
    return order, True


def _payment_mode(buyer, event, lines):
    """'door' (si paga all'ingresso) o 'online' per tutto l'ordine. Under the event lock."""
    modes = {booking.modalita_effettiva(c) for c, _, _ in lines}
    if len(modes) > 1:
        raise CheckoutError('mixed_payment_modes',
                            'I biglietti da pagare all\'ingresso si prenotano in un ordine a parte.')
    if modes != {'door'}:
        return 'online'
    asked = sum(q for _, q, _ in lines)
    already = booking.booked_tickets_count(buyer, event)
    if already + asked > event.max_tickets_per_order:
        raise CheckoutError(
            'too_many_bookings',
            f'Puoi tenere prenotati al massimo {event.max_tickets_per_order} biglietti da pagare all\'ingresso.',
            status=409, booked=already, max_booked=event.max_tickets_per_order)
    return 'door'


def _lock(order_id):
    """Lock event then order. Must run inside a transaction."""
    event_id = Order.objects.values_list('event_id', flat=True).get(pk=order_id)
    Event.objects.select_for_update().get(pk=event_id)
    return Order.objects.select_for_update().get(pk=order_id)


def _seats_still_free(order):
    lines = list(order.lines.select_related('category'))
    for line in lines:
        if availability.category_remaining(line.category, exclude_order=order) < line.quantity:
            return False
    left = availability.event_remaining(order.event, exclude_order=order)
    return left is None or left >= sum(l.quantity for l in lines)


def _issue(order, payment_intent_id, amount_cents, provider, booked=False):
    """Issue the tickets of a locked order. Caller holds the locks.

    booked=True: prenotazione da pagare all'ingresso, nessun pagamento registrato.
    """
    lines = list(order.lines.select_related('category').order_by('id'))
    prices, slots = [], []
    for line in lines:
        names = list(line.holder_names) + [''] * line.quantity
        for i in range(line.quantity):
            prices.append(line.unit_price_cents)
            slots.append((line, names[i]))
    discount_ids = pr.discount_categories(order)
    eligible = None if discount_ids is None else [i for i, (line, _) in enumerate(slots)
                                                  if line.category_id in discount_ids]
    paid_prices = _allocate_discount(prices, order.discount_cents, eligible)

    tickets = [
        Ticket.objects.create(category=line.category, owner=order.buyer, holder_name=name, order=order,
                              unit_price_cents=price)
        for (line, name), price in zip(slots, paid_prices)
    ]
    if booked:
        order.status = Order.STATUS_BOOKED
    else:
        PaymentRecord.objects.create(order=order, provider=provider, payment_intent_id=payment_intent_id,
                                     amount_cents=amount_cents)
        order.status = Order.STATUS_PAID
        order.paid_at = timezone.now()
    order.last_payment_error = ''
    order.save()
    fiscale.get_backend().on_tickets_issued(tickets)
    pr.on_tickets_issued(order, tickets)
    wallet.ensure_rows(tickets)
    outbox.enqueue_order_tickets(order)
    return tickets


def confirm_payment(order_id, payment_intent_id, amount_cents, provider):
    """The gateway confirmed a payment (webhook). Idempotent: safe on every retry.

    Returns (order, outcome) with outcome in 'issued', 'already_processed', 'duplicate',
    'no_capacity', 'underpaid'.
    """
    with transaction.atomic():
        order = _lock(order_id)
        if PaymentRecord.objects.filter(payment_intent_id=payment_intent_id).exists():
            return order, 'already_processed'

        if amount_cents != order.total_cents:
            logger.warning('Order %s: paid %s, expected %s', order.reference, amount_cents, order.total_cents)
        underpaid = 0 < amount_cents < order.total_cents

        if order.status in Order.PAID_STATUSES:
            # Second successful payment for the same order: keep the tickets, flag the money
            PaymentRecord.objects.create(order=order, provider=provider, payment_intent_id=payment_intent_id,
                                         amount_cents=amount_cents, kind=PaymentRecord.KIND_DUPLICATE)
            logger.error('Order %s paid twice (%s): to be refunded', order.reference, payment_intent_id)
            return order, 'duplicate'

        if order.status != Order.STATUS_PENDING:
            logger.warning('Order %s paid while %s', order.reference, order.status)
        if underpaid:
            # The amount is decided by the server (PaymentIntent created from total_cents): a
            # smaller confirmed amount means something is wrong. No tickets, money back.
            PaymentRecord.objects.create(order=order, provider=provider, payment_intent_id=payment_intent_id,
                                         amount_cents=amount_cents, kind=PaymentRecord.KIND_LATE)
            order.status = Order.STATUS_NEEDS_REFUND
            order.paid_at = timezone.now()
            order.last_payment_error = f'Importo pagato {amount_cents} inferiore al totale {order.total_cents}'
            order.save(update_fields=['status', 'paid_at', 'last_payment_error', 'updated_at'])
            logger.error('Order %s underpaid (%s < %s): no tickets, to be refunded',
                         order.reference, amount_cents, order.total_cents)
            return order, 'underpaid'
        if not _seats_still_free(order):
            # Paid after the reservation lapsed and the seats went to someone else
            PaymentRecord.objects.create(order=order, provider=provider, payment_intent_id=payment_intent_id,
                                         amount_cents=amount_cents, kind=PaymentRecord.KIND_LATE)
            order.status = Order.STATUS_NEEDS_REFUND
            order.paid_at = timezone.now()
            order.save(update_fields=['status', 'paid_at', 'updated_at'])
            outbox.enqueue_order_no_capacity(order)
            logger.error('Order %s paid without seats left: to be refunded', order.reference)
            return order, 'no_capacity'

        _issue(order, payment_intent_id, amount_cents, provider)
        return order, 'issued'


def mark_failed(order_id, reason=''):
    with transaction.atomic():
        order = _lock(order_id)
        if order.status != Order.STATUS_PENDING:
            return order
        order.status = Order.STATUS_FAILED
        order.last_payment_error = reason[:1000]
        order.save(update_fields=['status', 'last_payment_error', 'updated_at'])
        return order


def note_payment_error(order_id, reason):
    """A payment attempt failed but the customer can retry until the reservation expires."""
    Order.objects.filter(pk=order_id, status=Order.STATUS_PENDING).update(
        last_payment_error=reason[:1000], updated_at=timezone.now())


def mark_expired(order_id):
    with transaction.atomic():
        order = _lock(order_id)
        if order.status == Order.STATUS_PENDING:
            order.status = Order.STATUS_EXPIRED
            order.save(update_fields=['status', 'updated_at'])
        return order


def cancel_order(order):
    """The buyer gives up: free the seats and close the payment page."""
    from .payments import get_gateway
    with transaction.atomic():
        order = _lock(order.pk)
        if order.status != Order.STATUS_PENDING:
            return order, False
        order.status = Order.STATUS_CANCELLED
        order.save(update_fields=['status', 'updated_at'])
    get_gateway(order.payment_provider).cancel(order)
    return order, True


def expire_stale_orders(limit=200):
    """Periodic job: pending orders past their reservation become expired."""
    from .payments import PaymentError, get_gateway
    stale = list(Order.objects.filter(status=Order.STATUS_PENDING, expires_at__lte=timezone.now())
                 .values_list('pk', flat=True)[:limit])
    for pk in stale:
        order = mark_expired(pk)
        if order.status == Order.STATUS_EXPIRED and order.payment_provider != Order.PROVIDER_FREE:
            try:
                get_gateway(order.payment_provider).cancel(order)
            except PaymentError as exc:
                logger.info('Could not close payment of %s: %s', order.reference, exc)
    return len(stale)


def start_payment(order):
    """Ask the gateway for the payment page. On failure the reservation is released."""
    from .payments import PaymentError, get_gateway
    if order.payment_provider == Order.PROVIDER_FREE or order.status != Order.STATUS_PENDING:
        return None
    if order.payment_provider == Order.PROVIDER_BONIFICO:
        return get_gateway(Order.PROVIDER_BONIFICO).start_payment(order)
    gateway = get_gateway()
    if order.payment_provider != gateway.name:
        order.payment_provider = gateway.name
        order.save(update_fields=['payment_provider', 'updated_at'])
    try:
        return gateway.start_payment(order)
    except PaymentError:
        logger.exception('Payment start failed for order %s', order.reference)
        mark_failed(order.pk, 'Gateway di pagamento non disponibile')
        raise


def resume_payment(order):
    """Same checkout requested again (idempotency key): give back the same payment page."""
    from .payments import get_gateway
    if order.status != Order.STATUS_PENDING or not order.is_reserving:
        return None
    if order.payment_provider == Order.PROVIDER_BONIFICO:
        return get_gateway(Order.PROVIDER_BONIFICO).resume_payment(order)
    if not order.stripe_payment_intent_id:
        return start_payment(order)
    return get_gateway(order.payment_provider).resume_payment(order)
