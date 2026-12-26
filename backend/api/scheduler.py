"""
APScheduler configuration for GetInvolved backend.
Starts automatically when Django is ready.
"""
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from django.conf import settings
import logging

logger = logging.getLogger(__name__)

scheduler = BackgroundScheduler(timezone=settings.TIME_ZONE)


def start():
    from api.jobs import conclude_past_events

    scheduler.add_job(
        conclude_past_events,
        trigger=IntervalTrigger(minutes=30),
        id="conclude_past_events",
        max_instances=1,
        replace_existing=True,
    )
    # --- biglietteria ---
    import sys
    if getattr(settings, 'BIGLIETTERIA_SCHEDULER_ENABLED', False) and 'test' not in sys.argv:
        from biglietteria.jobs import run_maintenance
        scheduler.add_job(
            run_maintenance,
            trigger=IntervalTrigger(minutes=1),
            id="biglietteria_maintenance",
            max_instances=1,
            replace_existing=True,
        )
    # --- fine biglietteria ---
    scheduler.start()
    logger.info("APScheduler started – conclude_past_events runs every 30 min.")
