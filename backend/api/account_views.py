"""API dei link monouso: primo accesso del proprietario (ELEFIX §10) e password dimenticata.

Tutte pubbliche (``AllowAny``, nessuna autenticazione) e con limiti per IP e
per bersaglio (``backend/auth_throttles.py``). La logica sta in
``api/account_tokens.py``; le pagine del sito sono ``/setup-account``,
``/password-dimenticata`` e ``/reimposta-password``.
"""
import hmac

from django.conf import settings
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from backend.auth_throttles import AccountTokenIP, AccountTokenTarget, PasswordResetEmail, PasswordResetIP

from . import account_tokens as at
from .models import AccountToken

PROBLEM_TEXT = {
    'invalid': 'Questo link non è valido. Controlla di averlo copiato tutto, o chiedine uno nuovo.',
    'used': 'Questo link è già stato usato. Se serve, chiedine uno nuovo.',
    'expired': 'Questo link è scaduto. Chiedine uno nuovo.',
}
RESET_SENT = (
    'Se l\'email è di un account, ti abbiamo mandato un link per scegliere una nuova password. '
    'Controlla anche nello spam.'
)
PURPOSES = {'setup': AccountToken.PURPOSE_SETUP, 'reset': AccountToken.PURPOSE_RESET}


def _problem(problem):
    return Response({'code': problem, 'detail': PROBLEM_TEXT.get(problem, PROBLEM_TEXT['invalid'])},
                    status=status.HTTP_400_BAD_REQUEST)


def _session(user):
    refresh = RefreshToken.for_user(user)
    return {'access': str(refresh.access_token), 'refresh': str(refresh)}


class _Public(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]


class AccountLinkView(_Public):
    """POST {token, purpose: setup|reset} → il link vale? Per mostrare il modulo o l'errore."""
    throttle_classes = [AccountTokenIP, AccountTokenTarget]

    def post(self, request):
        purpose = PURPOSES.get(str(request.data.get('purpose') or ''))
        if purpose is None:
            return Response({'detail': 'purpose deve essere setup o reset.'}, status=status.HTTP_400_BAD_REQUEST)
        found = at.lookup(str(request.data.get('token') or ''), purpose)
        if not found.ok:
            return _problem(found.problem)
        return Response({'purpose': request.data.get('purpose'), 'email': found.token.email,
                         'expires_at': found.token.expires_at})


class _SetPasswordView(_Public):
    throttle_classes = [AccountTokenIP, AccountTokenTarget]
    purpose = ''

    def post(self, request):
        try:
            user = at.set_password_with_token(
                str(request.data.get('token') or ''), self.purpose, str(request.data.get('password') or ''))
        except at.TokenProblem as exc:
            return _problem(exc.problem)
        except at.WeakPassword as exc:
            return Response({'password': exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        self.after(user)
        return Response(_session(user))

    def after(self, user):
        pass


class SetupAccountView(_SetPasswordView):
    """POST {token, password}: il proprietario sceglie la password, entra e ELEFIX lo sa."""
    purpose = AccountToken.PURPOSE_SETUP

    def after(self, user):
        at.notify_elefix_onboarding_completed(user.email)


class PasswordResetConfirmView(_SetPasswordView):
    """POST {token, password}: nuova password dal link dell'email; chiude le altre sessioni."""
    purpose = AccountToken.PURPOSE_RESET


class PasswordResetRequestView(_Public):
    """POST {email}: stessa risposta che l'account esista o no (niente enumerazione)."""
    throttle_classes = [PasswordResetIP, PasswordResetEmail]

    def post(self, request):
        email = str(request.data.get('email') or '').strip()
        if not email or '@' not in email or len(email) > 254:
            return Response({'email': ['Scrivi la tua email.']}, status=status.HTTP_400_BAD_REQUEST)
        at.request_password_reset(email)
        return Response({'detail': RESET_SENT, 'minutes': settings.PASSWORD_RESET_MINUTES})


class OnboardingStatusView(_Public):
    """GET /api/v1/users/onboarding/status/?email= (guida ELEFIX §10.4), solo per ELEFIX.

    ELEFIX la chiama ogni 10 minuti da dentro il container, con
    ``X-Elefix-Auth-Token``, finché l'onboarding risulta in sospeso.
    """
    throttle_classes = []

    def get(self, request):
        expected = settings.ELEFIX_INSTANCE_AUTH_TOKEN
        given = request.headers.get('X-Elefix-Auth-Token', '')
        if not expected or not hmac.compare_digest(given.encode(), expected.encode()):
            return Response({'detail': 'Unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)
        return Response({'completed': at.owner_onboarding_completed(request.query_params.get('email', ''))})
