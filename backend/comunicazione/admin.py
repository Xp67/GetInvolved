from django.contrib import admin

from .models import Avviso, ContattoWhatsApp, DispositivoPush, MessaggioWhatsApp, Notifica


@admin.register(Avviso)
class AvvisoAdmin(admin.ModelAdmin):
    list_display = ("titolo", "tipo", "evento", "pubblicato", "destinatari", "creato_il")
    list_filter = ("tipo", "pubblicato")


@admin.register(Notifica)
class NotificaAdmin(admin.ModelAdmin):
    list_display = ("tipo", "user", "stato", "esito_push", "esito_whatsapp", "esito_email", "tentativi", "creata_il")
    list_filter = ("tipo", "stato", "esito_push", "esito_whatsapp", "esito_email")
    raw_id_fields = ("user", "ordine", "avviso", "evento")


@admin.register(ContattoWhatsApp)
class ContattoWhatsAppAdmin(admin.ModelAdmin):
    list_display = ("user", "numero", "consenso_il", "revocato_il", "origine")
    raw_id_fields = ("user",)


@admin.register(DispositivoPush)
class DispositivoPushAdmin(admin.ModelAdmin):
    list_display = ("user", "piattaforma", "creato_il", "ultimo_uso")
    raw_id_fields = ("user",)


@admin.register(MessaggioWhatsApp)
class MessaggioWhatsAppAdmin(admin.ModelAdmin):
    list_display = ("numero", "testo", "user", "revoca", "ricevuto_il")
