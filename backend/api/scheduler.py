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


def register_jobs(target):
    from api.jobs import conclude_past_events

    target.add_job(
        conclude_past_events,
        trigger=IntervalTrigger(minutes=30),
        id="conclude_past_events",
        max_instances=1,
        replace_existing=True,
    )
    # --- biglietteria ---
    if getattr(settings, 'BIGLIETTERIA_SCHEDULER_ENABLED', False):
        from biglietteria.jobs import register_jobs as register_ticketing_jobs
        register_ticketing_jobs(target)
    # --- fine biglietteria ---


def start():
    import sys
    if 'test' in sys.argv:
        # --- biglietteria --- no background jobs against the test database
        return
    register_jobs(scheduler)
    scheduler.start()
    logger.info("APScheduler started – conclude_past_events runs every 30 min.")
