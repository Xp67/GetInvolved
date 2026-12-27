from django.apps import AppConfig
from django.db.models.signals import post_migrate, post_save


def seed_permesso_comunicazione(sender, **kwargs):
    """Crea `comms.manage` sui database migrati prima che esistesse e lo dà al Super Admin
    (i database nuovi lo ricevono dalla migrazione RBAC di api, che legge PERMISSION_SEED).
    Il ruolo Base non lo riceve. Idempotente."""
    from api.models import AppPermission, PermissionCategory, Role
    from api.permission_registry import PERMISSION_SEED, Perms

    for nome_categoria, permessi in PERMISSION_SEED:
        for nome, codename in permessi:
            if codename != Perms.COMMS_MANAGE:
                continue
            categoria, _ = PermissionCategory.objects.get_or_create(name=nome_categoria)
            permesso, _ = AppPermission.objects.get_or_create(codename=codename, defaults={"name": nome, "category": categoria})
            super_admin = Role.objects.filter(name="Super Admin").first()
            if super_admin:
                super_admin.permissions.add(permesso)


def _email_biglietti_in_coda(sender, instance, created, **kwargs):
    # L'email dei biglietti entra nella coda nella stessa transazione che emette i
    # biglietti (biglietteria/services.py): lì accanto mettiamo anche WhatsApp e push
    # dell'ordine confermato, senza toccare il codice della biglietteria.
    if not created or instance.kind != sender.KIND_ORDER_TICKETS or instance.order_id is None:
        return
    from . import servizi
    servizi.accoda_ordine_confermato(instance.order)


class ComunicazioneConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "comunicazione"
    verbose_name = "Comunicazione e app"

    def ready(self):
        from biglietteria.models import OutboxEmail

        post_migrate.connect(seed_permesso_comunicazione, sender=self)
        post_save.connect(_email_biglietti_in_coda, sender=OutboxEmail, dispatch_uid="comunicazione-ordine")
