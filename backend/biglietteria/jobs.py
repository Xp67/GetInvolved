"""Periodic maintenance, idempotent: order expiry, Wallet and fiscal retries.

Run by the APScheduler (api/scheduler.py) and by `manage.py biglietteria_maintenance`.
"""
import logging

from django.db import close_old_connections

from . import fiscale, services, wallet

logger = logging.getLogger(__name__)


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
