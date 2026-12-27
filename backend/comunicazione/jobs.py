"""Job della comunicazione, registrati da api/scheduler.py. Idempotenti e tolleranti al
ritardo (standby ELEFIX §35.2): la coda recupera al risveglio, il promemoria parte appena
si è dentro la sua finestra (dal giorno prima all'ora scelta fino all'inizio della festa).
A mano: ``manage.py invia_notifiche``.
"""
import logging

from apscheduler.triggers.interval import IntervalTrigger
from django.db import close_old_connections

from . import servizi

logger = logging.getLogger(__name__)


def invia_notifiche_job():
    close_old_connections()
    try:
        return servizi.processa_coda()
    except Exception:
        logger.exception("comunicazione: giro della coda fallito")
        return "error"


def promemoria_job():
    close_old_connections()
    try:
        return servizi.accoda_promemoria()
    except Exception:
        logger.exception("comunicazione: promemoria non accodati")
        return "error"


def register_jobs(target):
    target.add_job(invia_notifiche_job, trigger=IntervalTrigger(seconds=30), id="comunicazione_invia",
                   max_instances=1, coalesce=True, replace_existing=True)
    target.add_job(promemoria_job, trigger=IntervalTrigger(minutes=15), id="comunicazione_promemoria",
                   max_instances=1, coalesce=True, replace_existing=True)
