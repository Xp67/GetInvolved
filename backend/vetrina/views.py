from django.conf import settings
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import NotAuthenticated, PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms

from . import font_caricati, google_fonts, services
from .models import SHOWCASE_SET_STATUSES, EventTheme, SiteSettings
from .serializers import EventThemeSerializer, SiteSettingsSerializer


def can_manage_showcase(user) -> bool:
    return bool(
        user and user.is_authenticated
        and (user.is_super_admin or user.has_app_permission(Perms.SITE_SHOWCASE_MANAGE))
    )


class CanManageShowcase(BasePermission):
    message = 'Serve il permesso per gestire la vetrina del sito.'

    def has_permission(self, request, view):
        return can_manage_showcase(request.user)


class PublicShowcaseView(APIView):
    """``GET /api/vetrina/``: evento in vetrina e tema (``event`` null se non c'è).

    ``?anteprima=<id>``: lo stesso per un evento qualsiasi, solo per chi gestisce la vetrina.
    """

    permission_classes = [AllowAny]

    def get(self, request):
        preview_id = request.query_params.get('anteprima')
        if preview_id:
            if not request.user or not request.user.is_authenticated:
                raise NotAuthenticated('Accedi per vedere l\'anteprima della vetrina.')
            if not can_manage_showcase(request.user):
                raise PermissionDenied('L\'anteprima della vetrina è riservata agli admin.')
            if not preview_id.isdigit():
                return Response({'detail': 'Evento non valido.'}, status=status.HTTP_400_BAD_REQUEST)
            event = get_object_or_404(
                Event.objects.select_related('theme', 'theme__heading_font_custom', 'theme__body_font_custom', 'organizer'),
                pk=int(preview_id),
            )
            response = Response(services.payload_for(event, preview=True))
            response['Cache-Control'] = 'private, no-store'
            return response

        response = Response(services.public_payload())
        response['Cache-Control'] = f'public, max-age={min(services.cache_seconds(), 15)}'
        return response


def _event_rows(showcase_id):
    events = Event.objects.select_related('theme').order_by('-date', '-id')
    rows = []
    for event in events:
        # RelatedObjectDoesNotExist è un AttributeError: senza allestimento dà None
        theme = getattr(event, 'theme', None)
        rows.append({
            'id': event.pk,
            'title': event.title,
            'status': event.status,
            'date': event.date.isoformat() if event.date else None,
            'is_showcase': event.pk == showcase_id,
            'can_showcase': event.status in SHOWCASE_SET_STATUSES,
            'theme_updated_at': theme.updated_at.isoformat() if theme else None,
        })
    return rows


class ShowcaseSettingsView(APIView):
    """``GET/PUT /api/vetrina/impostazioni/``: evento in vetrina (permesso ``site.showcase_manage``)."""

    permission_classes = [CanManageShowcase]

    def _response(self, settings_obj, request):
        data = SiteSettingsSerializer(settings_obj, context={'request': request}).data
        data['events'] = _event_rows(settings_obj.showcase_event_id)
        data['fonts'] = [{'value': v, 'label': label} for v, label in EventTheme.HEADING_FONT_CHOICES]
        data['body_fonts'] = [{'value': v, 'label': label} for v, label in EventTheme.BODY_FONT_CHOICES]
        return Response(data)

    def get(self, request):
        return self._response(SiteSettings.load(), request)

    def put(self, request):
        settings_obj = SiteSettings.load()
        serializer = SiteSettingsSerializer(settings_obj, data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save(updated_by=request.user)
        return self._response(settings_obj, request)


class EventThemeView(APIView):
    """``GET/PATCH /api/vetrina/eventi/<id>/tema/``: allestimento di un evento."""

    permission_classes = [CanManageShowcase]
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def _theme(self, pk):
        event = get_object_or_404(Event, pk=pk)
        return services.theme_for(event)

    def get(self, request, pk):
        return Response(EventThemeSerializer(self._theme(pk), context={'request': request}).data)

    def patch(self, request, pk):
        theme = self._theme(pk)
        serializer = EventThemeSerializer(theme, data=request.data, partial=True, context={'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(EventThemeSerializer(serializer.instance, context={'request': request}).data)


# ─── font da Google Fonts o da un indirizzo (docs/VETRINA.md) ────────────────

class _UserRate(SimpleRateThrottle):
    setting = ''

    def get_rate(self):
        return getattr(settings, self.setting)

    def get_cache_key(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return None
        return f'vetrina:{self.scope}:u{request.user.pk}'


class FontCatalogRate(_UserRate):
    scope = 'font-catalogo'
    setting = 'VETRINA_FONT_CATALOG_RATE'


class FontDownloadRate(_UserRate):
    scope = 'font-download'
    setting = 'VETRINA_FONT_DOWNLOAD_RATE'


def _kind(request):
    kind = request.data.get('kind')
    if kind not in ('heading', 'body'):
        return None
    return kind


def _font_error(exc):
    return Response({'detail': exc.message, 'code': exc.code}, status=status.HTTP_400_BAD_REQUEST)


def _int(value, default):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


class GoogleFontsView(APIView):
    """``GET /api/vetrina/font/google/?q=&categoria=&pagina=``: il catalogo (in cache sul server).

    ``POST {family, kind: heading|body}``: il server scarica la famiglia nei media
    e risponde col font (``font_caricati.summary``); poi si sceglie col PATCH del tema.
    """

    permission_classes = [CanManageShowcase]

    def get_throttles(self):
        return [FontDownloadRate()] if self.request.method == 'POST' else [FontCatalogRate()]

    def get(self, request):
        params = request.query_params
        try:
            data = google_fonts.search(
                q=params.get('q', ''), category=params.get('categoria', ''),
                page=_int(params.get('pagina'), 1), per_page=_int(params.get('per_pagina'), 24),
            )
        except google_fonts.CatalogError as exc:
            return Response({'detail': exc.message, 'code': 'catalogo'}, status=status.HTTP_502_BAD_GATEWAY)
        return Response(data)

    def post(self, request):
        kind = _kind(request)
        family = request.data.get('family')
        if not kind or not isinstance(family, str) or not family.strip():
            return Response({'detail': 'Servono family e kind (heading o body).'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            font = google_fonts.download_family(family.strip()[:100], kind, user=request.user)
        except google_fonts.CatalogError as exc:
            return Response({'detail': exc.message, 'code': 'catalogo'}, status=status.HTTP_502_BAD_GATEWAY)
        except font_caricati.FontError as exc:
            return _font_error(exc)
        return Response({'font': font_caricati.summary(font)}, status=status.HTTP_201_CREATED)


class FontFromUrlView(APIView):
    """``POST /api/vetrina/font/indirizzo/ {url, kind, family?}``: un CSS con
    ``@font-face`` (anche di Google Fonts) o un file woff2/woff/ttf/otf."""

    permission_classes = [CanManageShowcase]
    throttle_classes = [FontDownloadRate]

    def post(self, request):
        kind = _kind(request)
        url = request.data.get('url')
        family = request.data.get('family') or None
        if not kind or not isinstance(url, str) or not url.strip():
            return Response({'detail': 'Servono url e kind (heading o body).'}, status=status.HTTP_400_BAD_REQUEST)
        if family is not None and not isinstance(family, str):
            family = None
        try:
            font = font_caricati.from_url(url, kind, user=request.user, family=family)
        except font_caricati.FontError as exc:
            return _font_error(exc)
        return Response({'font': font_caricati.summary(font)}, status=status.HTTP_201_CREATED)
