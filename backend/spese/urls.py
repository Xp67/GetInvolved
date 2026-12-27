from django.urls import path

from . import views

# Montate su /api/spese/ (docs/ELEFIX.md, "Add-on documenti")
urlpatterns = [
    path('', views.SpeseView.as_view(), name='spese'),
    path('stato/', views.StatoView.as_view(), name='spese-stato'),
    path('analizza/', views.AnalizzaView.as_view(), name='spese-analizza'),
    path('riepilogo/', views.RiepilogoView.as_view(), name='spese-riepilogo'),
    path('<int:pk>/', views.SpesaView.as_view(), name='spesa'),
    path('<int:pk>/foto/', views.FotoView.as_view(), name='spesa-foto'),
]
