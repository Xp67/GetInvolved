"""How many tickets can still be sold: per category, per price-band group, per event.

A seat is taken by an issued ticket that is valid or used, and by a pending order whose
reservation has not expired yet. Cancelled and refunded tickets give the seat back.
"""
import datetime

from django.db.models import Sum
from django.utils import timezone

from .utils import local_datetime as _aware


def reserved_for_category(category, exclude_order=None):
    from .models import Order, OrderLine

    qs = OrderLine.objects.filter(
        category=category, order__status=Order.STATUS_PENDING, order__expires_at__gt=timezone.now(),
    )
    if exclude_order is not None:
        qs = qs.exclude(order=exclude_order)
    return qs.aggregate(n=Sum('quantity'))['n'] or 0


def issued_for_category(category):
    from api.models import Ticket

    return category.tickets.filter(status__in=Ticket.ACTIVE_STATUSES).count()


def category_remaining(category, exclude_order=None):
    left = category.total_quantity - issued_for_category(category) - reserved_for_category(category, exclude_order)
    return max(left, 0)


def event_taken(event, exclude_order=None):
    from api.models import Ticket
    from .models import Order, OrderLine

    issued = Ticket.objects.filter(category__event=event, status__in=Ticket.ACTIVE_STATUSES).count()
    reserved = OrderLine.objects.filter(
        order__event=event, order__status=Order.STATUS_PENDING, order__expires_at__gt=timezone.now(),
    )
    if exclude_order is not None:
        reserved = reserved.exclude(order=exclude_order)
    return issued + (reserved.aggregate(n=Sum('quantity'))['n'] or 0)


def event_remaining(event, exclude_order=None):
    """Seats left under the legal capacity, or None when the event has no limit."""
    if not event.legal_capacity:
        return None
    return max(event.legal_capacity - event_taken(event, exclude_order), 0)


def sale_window_state(category, now=None):
    """'open', 'not_started' or 'ended', from the category's sale dates."""
    now = now or timezone.now()
    start = _aware(category.sale_start_date, category.sale_start_time)
    end_time = category.sale_end_time or (None if category.sale_end_date is None else datetime.time(23, 59, 59))
    end = _aware(category.sale_end_date, end_time)
    if start and now < start:
        return 'not_started'
    if end and now >= end:
        return 'ended'
    return 'open'


def current_tier(categories, exclude_order=None, now=None):
    """First category of a price-band group that is on sale (window open and stock left)."""
    for category in sorted(categories, key=lambda c: (c.sort_order, c.id)):
        state = sale_window_state(category, now)
        if state == 'not_started':
            # Bands go in order: a later band never opens before an earlier one
            return None
        if state == 'ended':
            continue
        if category_remaining(category, exclude_order) > 0:
            return category
    return None


def offer(event, now=None):
    """What a buyer can choose now: one entry per category, with the on-sale flag."""
    categories = list(event.ticket_categories.all())
    groups = {}
    for c in categories:
        if c.tier_group:
            groups.setdefault(c.tier_group, []).append(c)
    on_sale_in_group = {name: current_tier(cats, now=now) for name, cats in groups.items()}
    capacity_left = event_remaining(event)

    result = []
    for c in sorted(categories, key=lambda c: (c.sort_order, c.id)):
        remaining = category_remaining(c)
        if capacity_left is not None:
            remaining = min(remaining, capacity_left)
        window = sale_window_state(c, now)
        if c.tier_group:
            on_sale = on_sale_in_group[c.tier_group] is not None and on_sale_in_group[c.tier_group].id == c.id
        else:
            on_sale = window == 'open' and remaining > 0
        if on_sale and remaining == 0:
            on_sale = False
        if remaining == 0:
            state = 'sold_out'
        elif window != 'open':
            state = window
        elif on_sale:
            state = 'on_sale'
        else:
            state = 'waiting'  # later band in its group, opens when the previous one ends
        result.append({'category': c, 'remaining': remaining, 'on_sale': on_sale, 'state': state})
    return result, capacity_left
