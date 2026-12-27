"""Token JWT che decadono quando cambia la password.

Con ``SIMPLE_JWT["CHECK_REVOKE_TOKEN"]`` simplejwt mette in ogni token
l'impronta della password (claim ``hash_password``) e ``JWTAuthentication``
rifiuta un access token la cui impronta non è più quella dell'utente. Il
rinnovo di simplejwt però non la controlla: lo fa questo serializer, così dopo
un reset o il primo accesso col magic-link anche i refresh già in giro
smettono di valere (401: il sito toglie i token e torna al login).

La lista nera di simplejwt (``token_blacklist``) non serve: un'app e una
tabella in più, che cresce a ogni login, per ottenere la stessa cosa.

Refresh emessi prima di questa versione (senza claim): valgono fino alla loro
scadenza (al massimo ``REFRESH_TOKEN_LIFETIME``) e il nuovo access token riceve
l'impronta attuale. Così l'aggiornamento non fa uscire nessuno.
"""
from django.contrib.auth import get_user_model
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.utils import get_md5_hash_password


def password_fingerprint(user) -> str:
    return get_md5_hash_password(user.password)


class RevocableTokenRefreshSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        refresh = RefreshToken(attrs['refresh'])  # firma, scadenza, tipo
        user_id = refresh.payload.get(api_settings.USER_ID_CLAIM)
        user = get_user_model().objects.filter(**{api_settings.USER_ID_FIELD: user_id}).first() if user_id else None
        if user is None or not api_settings.USER_AUTHENTICATION_RULE(user):
            raise AuthenticationFailed('Account non attivo.', 'no_active_account')
        current = password_fingerprint(user)
        claim = refresh.payload.get(api_settings.REVOKE_TOKEN_CLAIM)
        if claim is not None and claim != current:
            raise AuthenticationFailed('La password è cambiata: accedi di nuovo.', 'password_changed')
        access = refresh.access_token
        access[api_settings.REVOKE_TOKEN_CLAIM] = current
        return {'access': str(access)}
