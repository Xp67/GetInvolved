from django.contrib import admin

from .models import ImpostazioniBonifico, Movimento


@admin.register(Movimento)
class MovimentoAdmin(admin.ModelAdmin):
    list_display = ('ricevuto_il', 'importo_cents', 'valuta', 'causale', 'esito', 'ordine')
    list_filter = ('esito', 'ambiente')
    search_fields = ('causale', 'controparte_nome', 'external_id')
    raw_id_fields = ('ordine', 'gestito_da')


admin.site.register(ImpostazioniBonifico)
