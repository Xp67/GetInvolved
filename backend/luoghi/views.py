"""Proxy verso l'add-on Google Maps di ELEFIX per il campo indirizzo del pannello.

Il browser non può mandare `X-Elefix-Auth-Token` (segreto dell'istanza): chiama noi,
con il login dello staff, e noi chiamiamo ELEFIX (luoghi/elefix.py).
"""
import re

from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from django.conf import settings

from . import elefix

SESSION_RE = re.compile(r'^[0-9a-fA-F-]{8,64}$')


class IsStaffMember(BasePermission):
    """Solo chi entra nel pannello (/gestione/): admin e addetti ai lavori."""

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_staff_member)


class LuoghiRate(SimpleRateThrottle):
    scope = 'luoghi'

    def get_rate(self):
        return settings.LUOGHI_RATE

    def get_cache_key(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return None
        return f'luoghi:rate:u{request.user.pk}'


def _errore(exc):
    return Response({'detail': exc.detail, 'code': exc.code}, status=exc.status)


def _session(request):
    session = (request.query_params.get('session') or '').strip()
    if not SESSION_RE.match(session):
        raise elefix.LuoghiErrore(400, 'session_non_valida', 'Parametro session mancante o non valido.')
    return session


class StatoView(APIView):
    """GET /api/luoghi/stato/: il pannello sa se mostrare i suggerimenti."""
    permission_classes = [IsAuthenticated, IsStaffMember]

    def get(self, request):
        return Response({
            'attivo': elefix.is_active(),
            'stato': settings.GOOGLE_MAPS_STATUS or ('active' if elefix.is_configured() else 'locked'),
        })


class SuggerimentiView(APIView):
    """GET /api/luoghi/suggerimenti/?q=&session="""
    permission_classes = [IsAuthenticated, IsStaffMember]
    throttle_classes = [LuoghiRate]

    def get(self, request):
        q = (request.query_params.get('q') or '')[:200]
        try:
            session = _session(request)
            return Response({'suggerimenti': elefix.suggerimenti(q, session), 'session': session})
        except elefix.LuoghiErrore as exc:
            return _errore(exc)


class DettaglioView(APIView):
    """GET /api/luoghi/dettaglio/?place_id=&session="""
    permission_classes = [IsAuthenticated, IsStaffMember]
    throttle_classes = [LuoghiRate]

    def get(self, request):
        place_id = (request.query_params.get('place_id') or '').strip()
        try:
            session = _session(request)
            if not place_id or len(place_id) > 300:
                raise elefix.LuoghiErrore(400, 'place_id_non_valido', 'Parametro place_id mancante o non valido.')
            return Response(elefix.dettaglio(place_id, session))
        except elefix.LuoghiErrore as exc:
            return _errore(exc)
