from django.contrib import admin

from .models import RichiestaFattura


@admin.register(RichiestaFattura)
class RichiestaFatturaAdmin(admin.ModelAdmin):
    list_display = ('order', 'denominazione', 'tipo', 'stato', 'numero', 'nota_credito_stato', 'richiesta_il')
    list_filter = ('stato', 'tipo', 'nota_credito_stato')
    search_fields = ('order__reference', 'denominazione', 'partita_iva', 'codice_fiscale')
    raw_id_fields = ('order', 'gestita_da')
