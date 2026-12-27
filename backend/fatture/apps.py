from django.apps import AppConfig
from django.db.models.signals import post_migrate


class FattureConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'fatture'
    verbose_name = 'Fatture (SDI)'

    def ready(self):
        from backend.addon_comuni import seed_categorie
        post_migrate.connect(seed_categorie('Fatture'), sender=self, weak=False, dispatch_uid='fatture-permessi')
