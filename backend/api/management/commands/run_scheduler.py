"""Processo dedicato ai job pianificati (APScheduler).

    python manage.py run_scheduler

Lo avvia docker-entrypoint.sh accanto a gunicorn, una sola volta per container.
Esegue subito un giro di tutti i job (recupera quello che si è perso mentre il
container era fermo) e poi li ripete con il loro intervallo. Esce pulito su
SIGTERM/SIGINT.
"""
import logging
import signal

from apscheduler.schedulers.blocking import BlockingScheduler
from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import DEFAULT_DB_ALIAS, close_old_connections, connections
from django.db.migrations.executor import MigrationExecutor

from api.scheduler import register_jobs

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Esegue i job pianificati in un processo dedicato (uno per container)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--once",
            action="store_true",
            help="Esegue ogni job una volta ed esce (utile per test e cron esterni).",
        )

    def handle(self, *args, **options):
        scheduler = BlockingScheduler(timezone=settings.TIME_ZONE)
        register_jobs(scheduler)

        # Al primo avvio di un'istanza ELEFIX applica le migrazioni solo dopo
        # che il container è healthy: finché mancano, niente giro iniziale.
        if self._migrations_pending():
            logger.info("run_scheduler: migrazioni non ancora applicate, salto il giro iniziale")
        else:
            for job in scheduler.get_jobs():
                self._run_now(job)
        if options["once"]:
            return

        def _stop(signum, _frame):
            logger.info("run_scheduler: segnale %s, chiusura", signum)
            scheduler.shutdown(wait=False)

        signal.signal(signal.SIGTERM, _stop)
        signal.signal(signal.SIGINT, _stop)
        logger.info("run_scheduler: avviato con %d job", len(scheduler.get_jobs()))
        scheduler.start()

    @staticmethod
    def _migrations_pending():
        try:
            executor = MigrationExecutor(connections[DEFAULT_DB_ALIAS])
            return bool(executor.migration_plan(executor.loader.graph.leaf_nodes()))
        except Exception:  # noqa: BLE001
            logger.exception("run_scheduler: impossibile leggere lo stato delle migrazioni")
            return True
        finally:
            close_old_connections()

    @staticmethod
    def _run_now(job):
        close_old_connections()
        try:
            job.func(*job.args, **job.kwargs)
        except Exception:  # noqa: BLE001
            logger.exception("run_scheduler: job %s fallito al primo giro", job.id)
        finally:
            close_old_connections()
