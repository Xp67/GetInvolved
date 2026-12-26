"""Autenticazione per le letture pubbliche e limiti di richieste per utente e per IP.

I limiti di DRF usano la cache di Django: con più processi gunicorn e la cache in
memoria ogni processo conta per sé. I limiti di partite al minuto e al giorno sono
invece contati sul database (vedi views.AvvioPartita), quindi valgono comunque.
"""

from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken

from .conf import valore


class JWTFacoltativo(JWTAuthentication):
    """Come JWTAuthentication, ma un token scaduto o sbagliato rende la richiesta anonima invece di un 401."""

    def authenticate(self, request):
        try:
            return super().authenticate(request)
        except (InvalidToken, AuthenticationFailed):
            return None


class _Limite(SimpleRateThrottle):
    chiave_limite = ""
    per_ip = False

    def get_rate(self):
        return valore("LIMITI")[self.chiave_limite]

    def get_cache_key(self, request, view):
        if self.per_ip:
            ident = self.get_ident(request)
        elif request.user and request.user.is_authenticated:
            ident = f"u{request.user.pk}"
        else:
            return None
        return f"giochi:{self.chiave_limite}:{ident}"


class AvvioUtente(_Limite):
    scope = chiave_limite = "avvio_utente"


class AvvioIP(_Limite):
    scope = chiave_limite = "avvio_ip"
    per_ip = True


class RisultatoUtente(_Limite):
    scope = chiave_limite = "risultato_utente"


class RisultatoIP(_Limite):
    scope = chiave_limite = "risultato_ip"
    per_ip = True
