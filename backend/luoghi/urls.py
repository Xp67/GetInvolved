from django.urls import path

from . import views

# Montate su /api/luoghi/ (docs/ELEFIX.md, "Indirizzi: add-on Google Maps")
urlpatterns = [
    path('stato/', views.StatoView.as_view(), name='luoghi-stato'),
    path('suggerimenti/', views.SuggerimentiView.as_view(), name='luoghi-suggerimenti'),
    path('dettaglio/', views.DettaglioView.as_view(), name='luoghi-dettaglio'),
]
