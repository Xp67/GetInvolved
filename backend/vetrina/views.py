from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import NotAuthenticated, PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms

from . import services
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
            event = get_object_or_404(Event.objects.select_related('theme', 'organizer'), pk=int(preview_id))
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
