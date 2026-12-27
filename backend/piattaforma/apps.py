from django.apps import AppConfig
from django.db.models.signals import post_migrate

# Permessi di questa app: nascono sui database già migrati e vanno al solo Super Admin.
PERMESSI_APP = ("services.view", "services.google_business")


def seed_permessi_servizi(sender, **kwargs):
    """Crea i permessi dei Servizi ELEFIX sui database migrati prima che esistessero e li dà
    al Super Admin (i database nuovi li ricevono dalla migrazione RBAC di api, che legge
    PERMISSION_SEED). Il ruolo Base non li riceve. Idempotente."""
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED

    super_admin = Role.objects.filter(name="Super Admin").first()
    for nome_categoria, permessi in PERMISSION_SEED:
        for nome, codename in permessi:
            if codename not in PERMESSI_APP:
                continue
            categoria, _ = PermissionCategory.objects.get_or_create(name=nome_categoria)
            permesso, _ = AppPermission.objects.get_or_create(codename=codename, defaults={"name": nome, "category": categoria})
            if super_admin:
                super_admin.permissions.add(permesso)


class PiattaformaConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "piattaforma"
    verbose_name = "Servizi ELEFIX"

    def ready(self):
        post_migrate.connect(seed_permessi_servizi, sender=self)
