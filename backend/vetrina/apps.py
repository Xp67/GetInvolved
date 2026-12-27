from django.apps import AppConfig
from django.db.models.signals import post_delete, post_migrate, post_save

PERMISSION_CATEGORY = 'Sito'


def seed_site_permissions(sender, **kwargs):
    """Crea `site.showcase_manage` sui database migrati prima che esistesse e lo dà al
    Super Admin (i database nuovi lo ricevono dalla migrazione RBAC di api, che legge
    PERMISSION_SEED). Il ruolo Base non lo riceve. Idempotente."""
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED

    for category_name, perms in PERMISSION_SEED:
        if category_name != PERMISSION_CATEGORY:
            continue
        category, _ = PermissionCategory.objects.get_or_create(name=category_name)
        super_admin = Role.objects.filter(name='Super Admin').first()
        for display_name, codename in perms:
            perm, _ = AppPermission.objects.get_or_create(
                codename=codename, defaults={'name': display_name, 'category': category},
            )
            if super_admin:
                super_admin.permissions.add(perm)


def _invalidate(sender, **kwargs):
    from . import services
    services.invalidate()


class VetrinaConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'vetrina'
    verbose_name = 'Vetrina del sito'

    def ready(self):
        # I font scaricati (vetrina/font_caricati.py) si servono dai media: tipi
        # giusti anche dove il sistema non li conosce (python:slim, Windows).
        import mimetypes
        for mime, ext in (('font/woff2', '.woff2'), ('font/woff', '.woff'), ('font/ttf', '.ttf'), ('font/otf', '.otf')):
            mimetypes.add_type(mime, ext)
        post_migrate.connect(seed_site_permissions, sender=self)
        # La risposta pubblica è in cache: qualsiasi modifica all'evento, alle sue
        # fasce, al programma, all'allestimento o all'evento in vetrina la svuota.
        from api.models import Event, EventProgramItem, TicketCategory
        from .models import EventTheme, SiteSettings
        for model in (Event, EventProgramItem, TicketCategory, EventTheme, SiteSettings):
            post_save.connect(_invalidate, sender=model, dispatch_uid=f'vetrina-save-{model.__name__}')
            post_delete.connect(_invalidate, sender=model, dispatch_uid=f'vetrina-delete-{model.__name__}')
