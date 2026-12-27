from django.apps import AppConfig
from django.db.models.signals import post_migrate


class LiberatorieConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'liberatorie'
    verbose_name = 'Liberatorie (Firma)'

    def ready(self):
        from backend.addon_comuni import seed_categorie
        post_migrate.connect(seed_categorie('Liberatorie'), sender=self, weak=False, dispatch_uid='liberatorie-permessi')
