from django.urls import path

from . import gestione, views

urlpatterns = [
    path("", views.ElencoGiochi.as_view(), name="giochi-elenco"),
    path("evento/", views.EventoGiochi.as_view(), name="giochi-evento"),
    path("profilo/", views.ProfiloView.as_view(), name="giochi-profilo"),
    path("obiettivi/", views.ObiettiviView.as_view(), name="giochi-obiettivi"),
    path("partite/risultato/", views.InvioRisultato.as_view(), name="giochi-risultato"),
    # Pannello: giochi e obiettivi di un evento (permesso games.manage).
    path("gestione/catalogo/", gestione.Catalogo.as_view(), name="giochi-gestione-catalogo"),
    path("gestione/eventi/<int:evento_id>/giochi/", gestione.GiochiEvento.as_view(), name="giochi-gestione-giochi"),
    path("gestione/eventi/<int:evento_id>/obiettivi/", gestione.ObiettiviEvento.as_view(), name="giochi-gestione-obiettivi"),
    path("gestione/giochi/<int:pk>/", gestione.GiocoDettaglio.as_view(), name="giochi-gestione-gioco"),
    path("gestione/obiettivi/<int:pk>/", gestione.ObiettivoDettaglio.as_view(), name="giochi-gestione-obiettivo"),
    path("<slug:slug>/partite/", views.AvvioPartita.as_view(), name="giochi-avvio"),
    path("<slug:slug>/classifica/", views.ClassificaView.as_view(), name="giochi-classifica"),
]
