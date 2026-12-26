from django.apps import AppConfig
from django.db.models.signals import post_migrate


# Categories of PERMISSION_SEED this app owns (Pagamenti: payments.manage, Stripe Connect).
SEEDED_CATEGORIES = ('Biglietti', 'Pagamenti')


def seed_ticketing_permissions(sender, **kwargs):
    """Create the ticketing permissions on databases migrated before they existed.

    Fresh databases get them from api's RBAC seed migration, which reads PERMISSION_SEED.
    Idempotent: runs after every migrate.
    """
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED

    for category_name, perms in PERMISSION_SEED:
        if category_name not in SEEDED_CATEGORIES:
            continue
        category, _ = PermissionCategory.objects.get_or_create(name=category_name)
        for display_name, codename in perms:
            perm, _ = AppPermission.objects.get_or_create(
                codename=codename, defaults={'name': display_name, 'category': category},
            )
            super_admin = Role.objects.filter(name='Super Admin').first()
            if super_admin:
                super_admin.permissions.add(perm)

    # Tickets checked in before the status field existed
    from api.models import Ticket
    Ticket.objects.filter(is_checked_in=True, status=Ticket.STATUS_VALID).update(status=Ticket.STATUS_USED)


class BiglietteriaConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'biglietteria'
    verbose_name = 'Biglietteria'

    def ready(self):
        post_migrate.connect(seed_ticketing_permissions, sender=self)
