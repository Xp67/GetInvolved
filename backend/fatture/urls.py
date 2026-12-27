from django.urls import path

from . import views

# Montate su /api/fatture/ (docs/ELEFIX.md, "Add-on documenti")
urlpatterns = [
    path('ordini/<uuid:public_id>/', views.OrdineFatturaView.as_view(), name='fatture-ordine'),
    path('ordini/<uuid:public_id>/cortesia/', views.OrdineCortesiaView.as_view(), name='fatture-ordine-cortesia'),
    path('ordini/<uuid:public_id>/pdf/', views.OrdineFatturaPdfView.as_view(), name='fatture-ordine-pdf'),
    path('stato/', views.StatoView.as_view(), name='fatture-stato'),
    path('richieste/', views.RichiesteView.as_view(), name='fatture-richieste'),
    path('richieste/<int:pk>/', views.RichiestaView.as_view(), name='fatture-richiesta'),
    path('richieste/<int:pk>/cortesia/', views.StaffCortesiaView.as_view(), name='fatture-richiesta-cortesia'),
    path('richieste/<int:pk>/pdf/', views.StaffPdfView.as_view(), name='fatture-richiesta-pdf'),
    path('richieste/<int:pk>/<slug:azione>/', views.AzioneView.as_view(), name='fatture-richiesta-azione'),
]
