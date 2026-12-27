from django.contrib import admin

from .models import Intro, Tappa


@admin.register(Intro)
class IntroAdmin(admin.ModelAdmin):
    list_display = ('titolo', 'updated_at')


@admin.register(Tappa)
class TappaAdmin(admin.ModelAdmin):
    list_display = ('anno', 'data', 'titolo', 'tipo', 'luogo', 'pubblicata', 'ordine')
    list_filter = ('tipo', 'pubblicata')
    search_fields = ('titolo', 'testo', 'luogo')
