from django.apps import AppConfig
from django.db.models.signals import post_migrate


class SpeseConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'spese'
    verbose_name = 'Spese dell\'evento'

    def ready(self):
        from backend.addon_comuni import seed_categorie
        post_migrate.connect(seed_categorie('Spese'), sender=self, weak=False, dispatch_uid='spese-permessi')
