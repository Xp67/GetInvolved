from django.apps import AppConfig


class BonificiConfig(AppConfig):
    # Il permesso payments.bank_transfers sta nella categoria "Pagamenti", che crea già
    # la biglietteria (biglietteria/apps.py, SEEDED_CATEGORIES).
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'bonifici'
    verbose_name = 'Bonifici (Open Banking)'
