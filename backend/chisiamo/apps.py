from django.apps import AppConfig
from django.db.models.signals import post_delete, post_migrate, post_save


def seed_about_permission(sender, **kwargs):
    """Crea `site.about_manage` sui database migrati prima che esistesse e lo dà al
    Super Admin (i database nuovi lo ricevono dalla migrazione RBAC di api, che legge
    PERMISSION_SEED). Il ruolo Base non lo riceve. Idempotente."""
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED, Perms

    for category_name, perms in PERMISSION_SEED:
        for display_name, codename in perms:
            if codename != Perms.SITE_ABOUT_MANAGE:
                continue
            category, _ = PermissionCategory.objects.get_or_create(name=category_name)
            perm, _ = AppPermission.objects.get_or_create(
                codename=codename, defaults={'name': display_name, 'category': category},
            )
            super_admin = Role.objects.filter(name='Super Admin').first()
            if super_admin:
                super_admin.permissions.add(perm)


def _invalidate(sender, **kwargs):
    from . import services
    services.invalidate()


class ChiSiamoConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'chisiamo'
    verbose_name = 'Chi siamo'

    def ready(self):
        post_migrate.connect(seed_about_permission, sender=self)
        # La risposta pubblica è in cache: ogni modifica all'intro o alle tappe la svuota.
        from .models import Intro, Tappa
        for model in (Intro, Tappa):
            post_save.connect(_invalidate, sender=model, dispatch_uid=f'chisiamo-save-{model.__name__}')
            post_delete.connect(_invalidate, sender=model, dispatch_uid=f'chisiamo-delete-{model.__name__}')
