from django.urls import path

from . import views

# Montate su /api/chi-siamo/ (docs/CHI_SIAMO.md)
urlpatterns = [
    path('', views.PublicAboutView.as_view(), name='chisiamo-pubblica'),
    path('intro/', views.IntroView.as_view(), name='chisiamo-intro'),
    path('tappe/', views.TappaListView.as_view(), name='chisiamo-tappe'),
    path('tappe/<int:pk>/', views.TappaDetailView.as_view(), name='chisiamo-tappa'),
]
