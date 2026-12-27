from django.contrib import admin

from .models import CodiceInvito, RichiestaAmicizia


@admin.register(RichiestaAmicizia)
class RichiestaAmiciziaAdmin(admin.ModelAdmin):
    list_display = ("id", "da", "a", "stato", "via", "creata_il", "risposta_il")
    list_filter = ("stato", "via")
    search_fields = ("da__profilo_giochi__nickname", "a__profilo_giochi__nickname")
    raw_id_fields = ("da", "a")
    date_hierarchy = "creata_il"


@admin.register(CodiceInvito)
class CodiceInvitoAdmin(admin.ModelAdmin):
    list_display = ("utente", "codice", "creato_il")
    search_fields = ("utente__profilo_giochi__nickname", "codice")
    raw_id_fields = ("utente",)
