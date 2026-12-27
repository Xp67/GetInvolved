from django.contrib import admin

from .models import ImpostazioniLiberatorie, Liberatoria


@admin.register(Liberatoria)
class LiberatoriaAdmin(admin.ModelAdmin):
    list_display = ('ticket', 'tipo', 'stato', 'metodo', 'firmatario_cognome', 'firmata_il')
    list_filter = ('tipo', 'stato', 'metodo')
    search_fields = ('firmatario_cognome', 'firmatario_email', 'ticket__ticket_code')
    raw_id_fields = ('ticket', 'richiesta_da', 'verificata_da')
    exclude = ('documento', 'documento_firmato')


admin.site.register(ImpostazioniLiberatorie)
