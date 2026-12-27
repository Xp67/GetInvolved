from django.urls import path

from . import file_app, views

# Montate su /api/comunicazione/ (docs/ELEFIX.md, "Comunicazione e app").
# /api/push/devices/ e il webhook WhatsApp hanno percorsi del contratto ELEFIX: backend/urls.py.
urlpatterns = [
    path("avvisi/", views.AvvisiPubbliciView.as_view(), name="comunicazione-avvisi"),
    path("whatsapp/", views.ConsensoWhatsAppView.as_view(), name="comunicazione-whatsapp"),
    path("app/", views.AppConfigView.as_view(), name="comunicazione-app"),
    path("app/link-pdf/", file_app.LinkPdfView.as_view(), name="comunicazione-link-pdf"),
    path("app/pdf/<str:token>/", file_app.PdfFirmatoView.as_view(), name="comunicazione-pdf"),
    path("gestione/stato/", views.StatoGestioneView.as_view(), name="comunicazione-gestione-stato"),
    path("gestione/whatsapp/collega/", views.CollegaWhatsAppView.as_view(), name="comunicazione-whatsapp-collega"),
    path("gestione/avvisi/", views.AvvisiGestioneView.as_view(), name="comunicazione-gestione-avvisi"),
    path("gestione/avvisi/<int:pk>/", views.AvvisoGestioneDettaglioView.as_view(), name="comunicazione-gestione-avviso"),
    path("gestione/destinatari/", views.DestinatariView.as_view(), name="comunicazione-gestione-destinatari"),
]
