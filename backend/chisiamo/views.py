from rest_framework import generics
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms

from . import services
from .models import Intro, Tappa
from .serializers import IntroSerializer, TappaSerializer


def can_manage_about(user) -> bool:
    return bool(
        user and user.is_authenticated
        and (user.is_super_admin or user.has_app_permission(Perms.SITE_ABOUT_MANAGE))
    )


class CanManageAbout(BasePermission):
    message = 'Serve il permesso per gestire la pagina Chi siamo.'

    def has_permission(self, request, view):
        return can_manage_about(request.user)


class PublicAboutView(APIView):
    """``GET /api/chi-siamo/``: intro e tappe pubblicate, in ordine cronologico."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        response = Response(services.public_payload(request))
        response['Cache-Control'] = f'public, max-age={min(services.cache_seconds(), 15)}'
        return response


class IntroView(APIView):
    """``GET/PATCH /api/chi-siamo/intro/`` (JSON o multipart per l'immagine)."""

    permission_classes = [CanManageAbout]
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get(self, request):
        return Response(IntroSerializer(Intro.load(), context={'request': request}).data)

    def patch(self, request):
        serializer = IntroSerializer(Intro.load(), data=request.data, partial=True, context={'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(IntroSerializer(serializer.instance, context={'request': request}).data)

    put = patch


class TappaListView(generics.ListCreateAPIView):
    """``GET/POST /api/chi-siamo/tappe/``: tutte le tappe, anche quelle nascoste."""

    permission_classes = [CanManageAbout]
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    serializer_class = TappaSerializer
    queryset = Tappa.objects.all()
    pagination_class = None


class TappaDetailView(generics.RetrieveUpdateDestroyAPIView):
    """``GET/PATCH/PUT/DELETE /api/chi-siamo/tappe/<id>/``."""

    permission_classes = [CanManageAbout]
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    serializer_class = TappaSerializer
    queryset = Tappa.objects.all()
