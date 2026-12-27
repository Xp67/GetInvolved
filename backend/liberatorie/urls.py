from django.urls import path

from . import views

# Montate su /api/liberatorie/ (docs/ELEFIX.md, "Add-on documenti")
urlpatterns = [
    path('biglietti/<uuid:ticket_code>/', views.BigliettoView.as_view(), name='liberatorie-biglietto'),
    path('biglietti/<uuid:ticket_code>/<slug:tipo>/', views.PreparaView.as_view(), name='liberatorie-prepara'),
    path('eventi/<int:event_id>/', views.EventoView.as_view(), name='liberatorie-evento'),
    path('eventi/<int:event_id>/impostazioni/', views.ImpostazioniView.as_view(), name='liberatorie-impostazioni'),
    path('<uuid:public_id>/documento/', views.DocumentoView.as_view(), name='liberatorie-documento'),
    path('<uuid:public_id>/firmato/', views.FirmatoView.as_view(), name='liberatorie-firmato'),
    path('<uuid:public_id>/carica/', views.CaricaView.as_view(), name='liberatorie-carica'),
    path('<uuid:public_id>/aggiorna/', views.AggiornaView.as_view(), name='liberatorie-aggiorna'),
    path('<uuid:public_id>/verifica/', views.VerificaView.as_view(), name='liberatorie-verifica'),
]
