"""
APScheduler configuration for GetInvolved backend.

I job si registrano in `register_jobs`. In produzione li esegue un solo
processo dedicato, `python manage.py run_scheduler` (BlockingScheduler),
avviato da docker-entrypoint.sh accanto a gunicorn: così ogni job gira una
volta sola, qualunque sia il numero di worker web. `start()` resta per lo
sviluppo con SCHEDULER_IN_PROCESS=1.

Ogni job deve essere idempotente e tollerare il ritardo: con lo standby di
ELEFIX il container può essere fermo e il job recupera al risveglio.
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
        coalesce=True,
        replace_existing=True,
    )
    # --- biglietteria ---
    if getattr(settings, 'BIGLIETTERIA_SCHEDULER_ENABLED', False):
        from biglietteria.jobs import register_jobs as register_ticketing_jobs
        register_ticketing_jobs(target)
    # --- fine biglietteria ---
    # --- comunicazione --- (WhatsApp, push, promemoria: comunicazione/jobs.py)
    if getattr(settings, 'COMUNICAZIONE_SCHEDULER_ENABLED', False):
        from comunicazione.jobs import register_jobs as register_comunicazione_jobs
        register_comunicazione_jobs(target)
    # --- fine comunicazione ---


def start():
    import sys
    if 'test' in sys.argv:
        # --- biglietteria --- no background jobs against the test database
        return
    register_jobs(scheduler)
    scheduler.start()
    logger.info("APScheduler started in process with %d jobs.", len(scheduler.get_jobs()))
