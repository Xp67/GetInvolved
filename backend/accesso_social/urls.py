from django.urls import path

from . import views

# Montate su /api/v1/auth/social/: percorsi fissi del contratto ELEFIX (guida §29, §29.12).
urlpatterns = [
    path("config/", views.config, name="social-config"),
    path("complete/", views.complete, name="social-complete"),
    path("app/", views.app_consume, name="social-app"),
    path("exchange/", views.ScambioView.as_view(), name="social-exchange"),
]
