from django.contrib import admin

from .models import Spesa


@admin.register(Spesa)
class SpesaAdmin(admin.ModelAdmin):
    list_display = ('evento', 'descrizione', 'categoria', 'importo_cents', 'data', 'creata_da')
    list_filter = ('categoria', 'evento')
    exclude = ('foto',)
