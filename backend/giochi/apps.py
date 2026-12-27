from django.apps import AppConfig
from django.db.models.signals import post_migrate


def seed_permesso_giochi(sender, **kwargs):
    """Crea `games.manage` sui database migrati prima che esistesse e lo dà al Super Admin
    (i database nuovi lo ricevono dalla migrazione RBAC di api, che legge PERMISSION_SEED).
    Il ruolo Base non lo riceve. Idempotente."""
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED, Perms

    for nome_categoria, permessi in PERMISSION_SEED:
        for nome, codename in permessi:
            if codename != Perms.GAMES_MANAGE:
                continue
            categoria, _ = PermissionCategory.objects.get_or_create(name=nome_categoria)
            permesso, _ = AppPermission.objects.get_or_create(codename=codename, defaults={"name": nome, "category": categoria})
            super_admin = Role.objects.filter(name="Super Admin").first()
            if super_admin:
                super_admin.permissions.add(permesso)


class GiochiConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "giochi"
    verbose_name = "Giochi e community"

    def ready(self):
        post_migrate.connect(seed_permesso_giochi, sender=self)
