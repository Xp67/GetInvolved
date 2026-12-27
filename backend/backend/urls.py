"""
URL configuration for backend project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import path, include, re_path
from django.conf import settings
from django.conf.urls.static import static
from django.views.static import serve
from api.views import CreateUserView
from api import account_views
from backend.auth_throttles import ThrottledTokenObtainPairView, ThrottledTokenRefreshView
from django.http import HttpResponse
# --- biglietteria ---
from biglietteria.webhooks import elefix_payment_update
from biglietteria.connect import legacy_payments_redirect
# --- fine biglietteria ---
from backend import elefix_analytics
from piattaforma import urls as piattaforma_urls
from biglietteria import booking
# --- add-on documenti ---
from fatture import views as fatture_views
from bonifici import views as bonifici_views
from liberatorie import views as liberatorie_views
# --- fine add-on documenti ---
from comunicazione import views as comunicazione_views, webhook as comunicazione_webhook

def health(request):
    return HttpResponse("Yes, we are up and partying!, Cafa culo", content_type="text/plain")


urlpatterns = [
    re_path(r'^media/(?P<path>.*)$', serve, {'document_root': settings.MEDIA_ROOT}),
    path('admin/', admin.site.urls),
    path('api/user/register/', CreateUserView.as_view(), name='register'),
    # Login e rinnovo con limiti di frequenza (backend/auth_throttles.py)
    path('api/token/', ThrottledTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('api/token/refresh/', ThrottledTokenRefreshView.as_view(), name='token_refresh'),
    path('api-auth/', include('rest_framework.urls')),
    # Link monouso: primo accesso del proprietario (ELEFIX §10) e password dimenticata
    path('api/auth/account-link/', account_views.AccountLinkView.as_view(), name='account-link'),
    path('api/auth/setup-account/', account_views.SetupAccountView.as_view(), name='setup-account'),
    path('api/auth/password-reset/', account_views.PasswordResetRequestView.as_view(), name='password-reset'),
    path('api/auth/password-reset/confirm/', account_views.PasswordResetConfirmView.as_view(),
         name='password-reset-confirm'),
    # Percorso fisso del contratto ELEFIX (§10.4): riconciliazione dell'onboarding
    path('api/v1/users/onboarding/status/', account_views.OnboardingStatusView.as_view(),
         name='elefix-onboarding-status'),
    # --- biglietteria ---
    path('api/biglietteria/', include('biglietteria.urls')),
    # Fixed path of the ELEFIX contract (payment confirmations from the Stripe Connect broker)
    path('api/v1/payments/internal/payment-update/', elefix_payment_update, name='elefix-payment-update'),
    # Fixed link in ELEFIX/Stripe emails (Airlance's path) -> panel payments page.
    # Must stay above the SPA catch-all at the bottom.
    re_path(r'^admin-panel/impostazioni/pagamenti/?$', legacy_payments_redirect, name='legacy-payments-redirect'),
    # --- fine biglietteria ---
    # --- giochi ---
    path('api/giochi/', include('giochi.urls')),
    path('api/amici/', include('amici.urls')),
    # --- fine giochi ---
    # --- programma PR ---
    path('api/biglietteria/pr-codes/', include('pr.urls_validate')),
    path('api/pr/', include('pr.urls')),
    # --- fine programma PR ---
    # --- vetrina ---
    path('api/vetrina/', include('vetrina.urls')),
    # --- fine vetrina ---
    # --- chi siamo ---
    path('api/chi-siamo/', include('chisiamo.urls')),
    # --- fine chi siamo ---
    # --- luoghi ---
    path('api/luoghi/', include('luoghi.urls')),
    # --- fine luoghi ---
    # --- add-on documenti (SDI, Open Banking, Firma, AI) ---
    path('api/fatture/', include('fatture.urls')),
    path('api/bonifici/', include('bonifici.urls')),
    path('api/liberatorie/', include('liberatorie.urls')),
    path('api/spese/', include('spese.urls')),
    # Percorsi fissi del contratto ELEFIX (§16.5, §28.3, §27.3)
    path('api/v1/invoicing/event/', fatture_views.evento_sdi, name='elefix-invoicing-event'),
    path('api/v1/banking/internal/transactions/', bonifici_views.transazioni, name='elefix-banking-transactions'),
    path('api/v1/core/signature/callback/', liberatorie_views.callback_firma, name='elefix-signature-callback'),
    # Ritorno dalla banca dopo il consenso Open Banking (§28.2): sopra il catch-all del sito
    re_path(r'^impostazioni/banca/?$', bonifici_views.ritorno_banca, name='bonifici-ritorno-banca'),
    # --- fine add-on documenti ---
    # --- servizi ELEFIX ---
    path('api/elefix/analytics/', elefix_analytics.AnalyticsDashboardView.as_view(), name='elefix-analytics'),
    # Add-on (listing, ui-flags), PageSpeed, Google Business: app piattaforma
    path('api/elefix/', include('piattaforma.urls')),
    # Percorsi fissi del contratto ELEFIX: Google Business (§21.4), lock dell'Abbonamento Booking (§17.3)
    path('api/v1/integrations/google-business/', include(piattaforma_urls.contratto_urlpatterns)),
    path('api/v1/payments/internal/booking-lock-enforce/', booking.booking_lock_enforce, name='elefix-booking-lock-enforce'),
    # --- fine servizi ELEFIX ---
    # --- comunicazione e app --- (WhatsApp §18, App Android §26, login Google §29)
    path('api/comunicazione/', include('comunicazione.urls')),
    path('api/push/devices/', comunicazione_views.RegistraDispositivoView.as_view(), name='push-devices'),
    path('api/push/devices/unregister/', comunicazione_views.RimuoviDispositivoView.as_view(), name='push-devices-unregister'),
    # Percorsi fissi del contratto ELEFIX
    path('api/v1/chat/whatsapp/inbound/', comunicazione_webhook.whatsapp_inbound, name='whatsapp-inbound'),
    path('api/v1/auth/social/', include('accesso_social.urls')),
    # --- fine comunicazione e app ---
    path('api/', include('api.urls')),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)


# --- produzione ELEFIX ---
# Healthcheck, robots.txt e le due SPA (backend/spa.py). Il catch-all del sito
# deve restare l'ultima rotta: le rotte nuove vanno aggiunte sopra questo blocco.
from django.views.generic import RedirectView  # noqa: E402
from backend import spa  # noqa: E402

urlpatterns += [
    path("api/health", spa.health, name="health"),
    path("api/health/", spa.health),
    path("robots.txt", spa.robots_txt, name="robots-txt"),
    re_path(r"^gestione$", RedirectView.as_view(url="/gestione/", permanent=False)),
    re_path(r"^gestione/.*$", spa.admin_spa, name="admin-spa"),
    re_path(r"^(?!(?:api|api-auth|admin|media|static)(?:/|$)).*$", spa.client_spa, name="client-spa"),
]
# --- fine produzione ELEFIX ---
