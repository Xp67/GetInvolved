"""Limiti di frequenza per login, registrazione e rinnovo del token.

Due assi per il login (guida ELEFIX §24.9): per IP del client (password spraying su
tante email) e per bersaglio (tante password sulla stessa email). In cache va
sempre sha256 dell'identificativo, mai email o IP in chiaro. Se l'IP non si
conosce non si limita per IP: meglio un buco che un unico contatore per tutti.
I contatori stanno nella cache di Django (Redis in produzione, condivisa fra i
worker). Valori in settings.AUTH_RATES, sovrascrivibili da env.
"""
import hashlib

from django.conf import settings
from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from backend.auth_tokens import RevocableTokenRefreshSerializer


def _hash(value):
    return hashlib.sha256(str(value).encode()).hexdigest()[:32]


class _AuthRate(SimpleRateThrottle):
    def get_rate(self):
        return settings.AUTH_RATES[self.scope]


class _PerIp(_AuthRate):
    def get_cache_key(self, request, view):
        ip = self.get_ident(request)
        if not ip:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': _hash(ip)}


class LoginIP(_PerIp):
    scope = 'login_ip'


class LoginTarget(_AuthRate):
    scope = 'login_target'

    def get_cache_key(self, request, view):
        from django.contrib.auth import get_user_model
        field = get_user_model().USERNAME_FIELD
        try:
            target = str(request.data.get(field) or '').strip().lower()
        except Exception:  # noqa: BLE001 - corpo illeggibile: lo rifiuta la view
            return None
        if not target:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': _hash(target)}


class RegisterIP(_PerIp):
    scope = 'register_ip'


class RefreshIP(_PerIp):
    scope = 'refresh_ip'


class ThrottledTokenObtainPairView(TokenObtainPairView):
    throttle_classes = [LoginIP, LoginTarget]


class ThrottledTokenRefreshView(TokenRefreshView):
    throttle_classes = [RefreshIP]
    # Rifiuta i refresh di prima di un cambio password (backend/auth_tokens.py).
    serializer_class = RevocableTokenRefreshSerializer


class _PerTarget(_AuthRate):
    """Limite per bersaglio (un campo del corpo), sempre hashato in cache."""
    field = ''

    def get_cache_key(self, request, view):
        try:
            target = str(request.data.get(self.field) or '').strip().lower()
        except Exception:  # noqa: BLE001 - corpo illeggibile: lo rifiuta la view
            return None
        if not target:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': _hash(target)}


# "Password dimenticata?": per IP e per email (tante email da un IP, tanti
# invii alla stessa casella). Il 429 vale uguale che l'email esista o no.
class PasswordResetIP(_PerIp):
    scope = 'reset_ip'


class PasswordResetEmail(_PerTarget):
    scope = 'reset_email'
    field = 'email'


# Link monouso (setup-account e reimposta-password): verifica e uso del token.
class AccountTokenIP(_PerIp):
    scope = 'account_token_ip'


class AccountTokenTarget(_PerTarget):
    scope = 'account_token_target'
    field = 'token'
