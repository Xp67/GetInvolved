"""
Background scheduler job that auto-concludes events whose date has passed.
"""
from django.utils import timezone
from api.models import Event
import logging

logger = logging.getLogger(__name__)


def conclude_past_events():
    """
    Mark all PUBLISHED events whose date is in the past as CONCLUDED.

    "Today" is the local date in TIME_ZONE (Europe/Rome): an event dated
    31 October concludes at midnight Italian time, not at 01:00/02:00.
    """
    today = timezone.localdate()
    updated = Event.objects.filter(
        status='PUBLISHED',
        date__isnull=False,
        date__lt=today
    ).update(status='CONCLUDED')

    if updated:
        logger.info(f"Auto-concluded {updated} event(s) past their date.")
