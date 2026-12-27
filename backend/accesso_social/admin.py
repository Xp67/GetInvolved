from django.contrib import admin

from .models import IdentitaSocial


@admin.register(IdentitaSocial)
class IdentitaSocialAdmin(admin.ModelAdmin):
    list_display = ("email", "provider", "user", "collegata_il", "ultimo_accesso")
    search_fields = ("email",)
    raw_id_fields = ("user",)
