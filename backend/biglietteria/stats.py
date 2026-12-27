from django.db.models import Count, Q, Sum

from api.models import Ticket

from . import availability
from .models import FiscalTitle, Order, PaymentRecord
from .utils import to_cents


def event_stats(event):
    tickets = Ticket.objects.filter(category__event=event)
    categories = []
    for c in event.ticket_categories.all():
        ct = tickets.filter(category=c)
        sold = ct.filter(status__in=Ticket.ACTIVE_STATUSES)
        categories.append({
            'id': c.id,
            'name': c.name,
            'tier_group': c.tier_group,
            'sort_order': c.sort_order,
            'price_cents': to_cents(c.price),
            'total_quantity': c.total_quantity,
            'sold': sold.count(),
            'reserved': availability.reserved_for_category(c),
            'remaining': availability.category_remaining(c),
            'checked_in': ct.filter(status=Ticket.STATUS_USED).count(),
            'refunded': ct.filter(status=Ticket.STATUS_REFUNDED).count(),
            'void': ct.filter(status=Ticket.STATUS_VOID).count(),
            'revenue_cents': sold.aggregate(n=Sum('unit_price_cents'))['n'] or 0,
        })

    orders = Order.objects.filter(event=event)
    paid_orders = orders.filter(status__in=Order.PAID_STATUSES)
    primary = PaymentRecord.objects.filter(order__event=event, kind=PaymentRecord.KIND_PRIMARY)
    gross = primary.aggregate(n=Sum('amount_cents'))['n'] or 0
    refunded = PaymentRecord.objects.filter(order__event=event).aggregate(n=Sum('refunded_cents'))['n'] or 0
    fiscal = FiscalTitle.objects.filter(ticket__category__event=event)
    active = tickets.filter(status__in=Ticket.ACTIVE_STATUSES)

    return {
        'event': {'id': event.id, 'title': event.title, 'legal_capacity': event.legal_capacity},
        'categories': categories,
        'totals': {
            'sold': active.count(),
            'checked_in': tickets.filter(status=Ticket.STATUS_USED).count(),
            'not_checked_in': tickets.filter(status=Ticket.STATUS_VALID).count(),
            'refunded_tickets': tickets.filter(status=Ticket.STATUS_REFUNDED).count(),
            'void_tickets': tickets.filter(status=Ticket.STATUS_VOID).count(),
            'reserved': sum(c['reserved'] for c in categories),
            'capacity_remaining': availability.event_remaining(event),
            'orders_paid': paid_orders.count(),
            'gross_cents': gross,
            'refunded_cents': refunded,
            'net_cents': gross - (primary.aggregate(n=Sum('refunded_cents'))['n'] or 0),
            'fiscal_printed': fiscal.filter(status=FiscalTitle.STATUS_PRINTED).count(),
            'fiscal_to_print': fiscal.filter(status=FiscalTitle.STATUS_TO_PRINT, ticket__status__in=Ticket.ACTIVE_STATUSES).count(),
            'fiscal_issued': fiscal.filter(status=FiscalTitle.STATUS_ISSUED).count(),
            'fiscal_errors': fiscal.filter(status=FiscalTitle.STATUS_ERROR).count(),
            'checked_in_without_fiscal': tickets.filter(status=Ticket.STATUS_USED).exclude(
                fiscal_title__status__in=[FiscalTitle.STATUS_PRINTED, FiscalTitle.STATUS_ISSUED]).count(),
        },
        # Abbonamento Booking: prenotazioni da pagare all'ingresso (incassato = già entrati)
        'door': _door_totals(event),
        'orders_by_status': dict(orders.values_list('status').annotate(n=Count('id'))),
        'payment_issues': payment_issues(event),
    }


def _door_totals(event):
    door = Ticket.objects.filter(category__event=event, order__status=Order.STATUS_BOOKED,
                                 order__payment_provider=Order.PROVIDER_DOOR)
    due = door.filter(status=Ticket.STATUS_VALID)
    used = door.filter(status=Ticket.STATUS_USED)
    return {
        'booked_tickets': due.count() + used.count(),
        'due_cents': due.aggregate(n=Sum('unit_price_cents'))['n'] or 0,
        'collected_cents': used.aggregate(n=Sum('unit_price_cents'))['n'] or 0,
    }


def payment_issues(event):
    """Duplicate or late payments still to refund (refund each with organizer/payments/<id>/refund/)."""
    issues = (PaymentRecord.objects.filter(order__event=event).exclude(kind=PaymentRecord.KIND_PRIMARY)
              .select_related('order').order_by('id'))
    return [{
        'payment_id': p.id, 'order_id': str(p.order.public_id), 'order_reference': p.order.reference,
        'kind': p.kind, 'amount_cents': p.amount_cents, 'refunded_cents': p.refunded_cents,
    } for p in issues if p.needs_refund]
