from django.contrib import admin

from .models import EventTheme, FontCaricato, SiteSettings


@admin.register(EventTheme)
class EventThemeAdmin(admin.ModelAdmin):
    list_display = ('event', 'primary_color', 'accent_color', 'heading_font', 'body_font', 'updated_at')


@admin.register(FontCaricato)
class FontCaricatoAdmin(admin.ModelAdmin):
    list_display = ('family', 'source', 'kind', 'license', 'size', 'created_at', 'created_by')
    list_filter = ('source', 'kind')
    readonly_fields = ('files', 'size', 'created_at', 'created_by', 'source_url', 'css_name')


@admin.register(SiteSettings)
class SiteSettingsAdmin(admin.ModelAdmin):
    list_display = ('__str__', 'showcase_event', 'updated_at', 'updated_by')

    def has_add_permission(self, request):
        return not SiteSettings.objects.exists()

    def has_delete_permission(self, request, obj=None):
        return False
