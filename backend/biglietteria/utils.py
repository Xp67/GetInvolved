import datetime
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone


def event_timezone():
    return ZoneInfo(getattr(settings, 'BIGLIETTERIA_EVENT_TIMEZONE', 'Europe/Rome'))


def local_datetime(date, time=None):
    """Aware datetime from a date and a time entered in the event's local zone."""
    if not date:
        return None
    return datetime.datetime.combine(date, time or datetime.time(0, 0), tzinfo=event_timezone())


def event_start(event):
    return local_datetime(event.date, event.start_time) if event.start_time else None


def event_end(event):
    if not event.date or not event.end_time:
        return None
    end = local_datetime(event.date, event.end_time)
    start = event_start(event)
    if start and end <= start:
        # Night events end after midnight
        end = local_datetime(event.date + datetime.timedelta(days=1), event.end_time)
    return end


def to_cents(amount):
    return int((Decimal(amount) * 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def cents_str(cents):
    return f'{cents / 100:.2f}'


def euro(cents):
    return f'€ {cents / 100:.2f}'.replace('.', ',')


def now():
    return timezone.now()
