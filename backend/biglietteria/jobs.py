"""Periodic jobs, all idempotent and tolerant to delay (ELEFIX standby).

Registered by `register_jobs(scheduler)`, called from api/scheduler.py register_jobs().
On ELEFIX they run in the single `manage.py run_scheduler` process of the container.
Manual runs: `manage.py send_outbox` and `manage.py biglietteria_maintenance`.
"""
import logging

from apscheduler.triggers.interval import IntervalTrigger
from django.db import close_old_connections

from . import fiscale, outbox, services, wallet

logger = logging.getLogger(__name__)


def send_outbox_job():
    close_old_connections()
    try:
        return outbox.process_outbox()
    except Exception:
        logger.exception('biglietteria outbox job failed')
        return 'error'


def run_maintenance():
    close_old_connections()
    done = {}
    for name, job in (
        ('expired_orders', services.expire_stale_orders),
        ('wallet_synced', wallet.sync_due),
        ('fiscal_processed', lambda: fiscale.get_backend().process_pending()),
    ):
        try:
            done[name] = job()
        except Exception:
            # One failing job must not stop the others
            logger.exception('biglietteria job %s failed', name)
            done[name] = 'error'
    return done


def register_jobs(target):
    target.add_job(send_outbox_job, trigger=IntervalTrigger(seconds=30), id='biglietteria_send_outbox',
                   max_instances=1, coalesce=True, replace_existing=True)
    target.add_job(run_maintenance, trigger=IntervalTrigger(minutes=1), id='biglietteria_maintenance',
                   max_instances=1, coalesce=True, replace_existing=True)
