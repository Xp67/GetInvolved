from django.urls import path

from . import views

# Montate su /api/bonifici/ (docs/ELEFIX.md, "Add-on documenti")
urlpatterns = [
    path('stato/', views.StatoView.as_view(), name='bonifici-stato'),
    path('impostazioni/', views.ImpostazioniView.as_view(), name='bonifici-impostazioni'),
    path('banche/', views.BancheView.as_view(), name='bonifici-banche'),
    path('collega/', views.CollegaView.as_view(), name='bonifici-collega'),
    path('leggi/', views.LeggiView.as_view(), name='bonifici-leggi'),
    path('scollega/', views.ScollegaView.as_view(), name='bonifici-scollega'),
    path('movimenti/', views.MovimentiView.as_view(), name='bonifici-movimenti'),
    path('movimenti/<int:pk>/<slug:azione>/', views.MovimentoAzioneView.as_view(), name='bonifici-movimento-azione'),
    path('ordini/', views.OrdiniView.as_view(), name='bonifici-ordini'),
    path('ordini/<uuid:public_id>/segna-pagato/', views.SegnaPagatoView.as_view(), name='bonifici-segna-pagato'),
]
