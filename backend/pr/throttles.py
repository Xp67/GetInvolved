"""Optional login and rate limits for the public PR endpoints.

DRF throttles count in Django's cache (Redis in production, see settings.py), so the
limits hold across gunicorn workers.
"""
from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken

from .conf import value


class OptionalJWT(JWTAuthentication):
    """Like JWTAuthentication, but a bad or expired token makes the request anonymous instead of 401."""

    def authenticate(self, request):
        try:
            return super().authenticate(request)
        except (InvalidToken, AuthenticationFailed):
            return None


class _Rate(SimpleRateThrottle):
    key = ''
    per_ip = False

    def get_rate(self):
        return value('RATES')[self.key]

    def get_cache_key(self, request, view):
        if self.per_ip:
            ident = self.get_ident(request)
        elif request.user and request.user.is_authenticated:
            ident = f'u{request.user.pk}'
        else:
            return None
        return f'pr:{self.key}:{ident}'


class ValidateIP(_Rate):
    scope = key = 'validate_ip'
    per_ip = True


class ValidateUser(_Rate):
    scope = key = 'validate_user'


class ClickIP(_Rate):
    scope = key = 'click_ip'
    per_ip = True


class CodeChangeUser(_Rate):
    scope = key = 'code_change_user'
