from django.apps import AppConfig
from django.db.models.signals import post_migrate

PERMISSION_CATEGORY = 'Programma PR'


def seed_pr_permissions(sender, **kwargs):
    """Create `pr.manage` on databases migrated before it existed (fresh databases get it
    from api's RBAC seed migration, which reads PERMISSION_SEED). Idempotent."""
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


class PrConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'pr'
    verbose_name = 'Programma PR'

    def ready(self):
        post_migrate.connect(seed_pr_permissions, sender=self)
