from django.urls import path

from . import views

urlpatterns = [
    path("", views.RiepilogoView.as_view(), name="amici-riepilogo"),
    path("cerca/", views.CercaView.as_view(), name="amici-cerca"),
    path("richieste/", views.RichiesteView.as_view(), name="amici-richieste"),
    path("richieste/<int:pk>/", views.RichiestaView.as_view(), name="amici-richiesta"),
    path("richieste/<int:pk>/accetta/", views.AccettaView.as_view(), name="amici-accetta"),
    path("richieste/<int:pk>/rifiuta/", views.RifiutaView.as_view(), name="amici-rifiuta"),
    path("amicizie/<int:pk>/", views.AmiciziaView.as_view(), name="amici-amicizia"),
    path("invito/rigenera/", views.RigeneraInvitoView.as_view(), name="amici-invito-rigenera"),
    path("invito/<str:codice>/", views.InvitoView.as_view(), name="amici-invito"),
]
