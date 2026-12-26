from django.apps import AppConfig
from django.conf import settings


class ApiConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'api'

    def ready(self):
        # I job pianificati girano in un processo dedicato
        # (`python manage.py run_scheduler`, avviato da docker-entrypoint.sh).
        # Avviarli qui li farebbe girare una volta per ogni worker gunicorn e
        # anche dentro migrate, test e shell. SCHEDULER_IN_PROCESS=1 li
        # riaccende nel processo corrente, solo per lo sviluppo.
        if getattr(settings, "SCHEDULER_IN_PROCESS", False):
            from api import scheduler
            scheduler.start()
