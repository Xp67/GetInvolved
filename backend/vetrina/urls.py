from django.urls import path

from . import views

# Montate su /api/vetrina/ (docs/VETRINA.md)
urlpatterns = [
    path('', views.PublicShowcaseView.as_view(), name='vetrina-pubblica'),
    path('impostazioni/', views.ShowcaseSettingsView.as_view(), name='vetrina-impostazioni'),
    path('eventi/<int:pk>/tema/', views.EventThemeView.as_view(), name='vetrina-tema'),
    path('font/google/', views.GoogleFontsView.as_view(), name='vetrina-font-google'),
    path('font/indirizzo/', views.FontFromUrlView.as_view(), name='vetrina-font-indirizzo'),
]
