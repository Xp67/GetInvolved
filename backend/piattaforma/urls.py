from django.urls import path

from . import gbp_views, views

# Montate in backend/urls.py: /api/elefix/ (pannello e sito)
urlpatterns = [
    path("servizi/", views.ServiziView.as_view(), name="elefix-servizi"),
    path("addons/", views.AddonFlagsView.as_view(), name="elefix-addons"),
    path("pagespeed/", views.PageSpeedView.as_view(), name="elefix-pagespeed"),
    path("google-business/stato/", gbp_views.StatoView.as_view(), name="gbp-stato"),
    path("google-business/sedi/", gbp_views.SediView.as_view(), name="gbp-sedi"),
    path("google-business/sede/", gbp_views.SedeView.as_view(), name="gbp-sede"),
    path("google-business/scheda/", gbp_views.SchedaView.as_view(), name="gbp-scheda"),
    path("google-business/sincronizza/", gbp_views.SincronizzaView.as_view(), name="gbp-sincronizza"),
    path("google-business/recensioni/", gbp_views.RecensioniView.as_view(), name="gbp-recensioni"),
    path("google-business/recensioni/<int:pk>/risposta/", gbp_views.RispostaView.as_view(), name="gbp-risposta"),
    path("google-business/scollega/", gbp_views.ScollegaView.as_view(), name="gbp-scollega"),
]

# Percorsi fissi del contratto ELEFIX (§21.4), montati in backend/urls.py
contratto_urlpatterns = [
    path("oauth/complete/", gbp_views.oauth_complete, name="gbp-oauth-complete"),
    path("pull/", gbp_views.pull, name="gbp-pull"),
    path("disconnect-notify/", gbp_views.disconnect_notify, name="gbp-disconnect-notify"),
]
