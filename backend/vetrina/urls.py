from django.urls import path

from . import views

# Montate su /api/vetrina/ (docs/VETRINA.md)
urlpatterns = [
    path('', views.PublicShowcaseView.as_view(), name='vetrina-pubblica'),
    path('impostazioni/', views.ShowcaseSettingsView.as_view(), name='vetrina-impostazioni'),
    path('eventi/<int:pk>/tema/', views.EventThemeView.as_view(), name='vetrina-tema'),
]
