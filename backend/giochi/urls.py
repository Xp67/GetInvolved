from django.urls import path

from . import views

urlpatterns = [
    path("", views.ElencoGiochi.as_view(), name="giochi-elenco"),
    path("profilo/", views.ProfiloView.as_view(), name="giochi-profilo"),
    path("obiettivi/", views.ObiettiviView.as_view(), name="giochi-obiettivi"),
    path("partite/risultato/", views.InvioRisultato.as_view(), name="giochi-risultato"),
    path("<slug:slug>/partite/", views.AvvioPartita.as_view(), name="giochi-avvio"),
    path("<slug:slug>/classifica/", views.ClassificaView.as_view(), name="giochi-classifica"),
]
