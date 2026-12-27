from django.contrib import admin

from .models import EventTheme, SiteSettings


@admin.register(EventTheme)
class EventThemeAdmin(admin.ModelAdmin):
    list_display = ('event', 'primary_color', 'accent_color', 'heading_font', 'body_font', 'updated_at')


@admin.register(SiteSettings)
class SiteSettingsAdmin(admin.ModelAdmin):
    list_display = ('__str__', 'showcase_event', 'updated_at', 'updated_by')

    def has_add_permission(self, request):
        return not SiteSettings.objects.exists()

    def has_delete_permission(self, request, obj=None):
        return False
