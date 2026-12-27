import traceback

from django.contrib.auth import get_user_model
from django.http import HttpResponse
from django.shortcuts import get_object_or_404

from backend.auth_throttles import RegisterIP
from rest_framework import generics, filters, status
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Event, Role, AppPermission, PermissionCategory, Ticket, TicketCategory
from .permissions import HasAppPermission, EventPermission, IsEventOwnerOrHasPermission, can_manage_event_tickets, can_access_ticket
from .permission_registry import Perms
from .serializers import (
    UserSerializer, ProfiloSerializer, RuoliUtenteSerializer, EventSerializer, RoleSerializer,
    PermissionCategorySerializer, AppPermissionSerializer,
    RegisterSerializer, AffiliateSerializer, TicketCategorySerializer,
    TicketSerializer, OnboardingSerializer, EventProgramSerializer, EventProgramItemSerializer,
)
from .services.ticket_pdf import TicketNotValid, generate_ticket_pdf

User = get_user_model()


# ---------------------------------------------------------------------------
# Event views
# ---------------------------------------------------------------------------

class EventListCreate(generics.ListCreateAPIView):
    queryset = Event.objects.all()
    serializer_class = EventSerializer
    permission_classes = [EventPermission]

    def perform_create(self, serializer):
        serializer.save(organizer=self.request.user)

    def get_queryset(self):
        user = self.request.user
        if user.is_super_admin or user.has_app_permission(Perms.EVENTS_VIEW_ALL):
            return Event.objects.all()
        if user.has_app_permission(Perms.EVENTS_VIEW_OWN):
            return Event.objects.filter(organizer=user)
        return Event.objects.none()


class EventDelete(generics.DestroyAPIView):
    serializer_class = EventSerializer
    permission_classes = [EventPermission]

    def get_queryset(self):
        user = self.request.user
        if user.is_super_admin or user.has_app_permission(Perms.EVENTS_DELETE_ALL):
            return Event.objects.all()
        if user.has_app_permission(Perms.EVENTS_DELETE_OWN):
            return Event.objects.filter(organizer=user)
        return Event.objects.none()

    def perform_destroy(self, instance):
        if instance.status != 'DRAFT':
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Solo gli eventi in bozza possono essere eliminati.")
        super().perform_destroy(instance)


class EventUpdate(generics.UpdateAPIView):
    serializer_class = EventSerializer
    permission_classes = [EventPermission]

    def get_queryset(self):
        user = self.request.user
        if user.is_super_admin or user.has_app_permission(Perms.EVENTS_EDIT_ALL):
            return Event.objects.all()
        if user.has_app_permission(Perms.EVENTS_EDIT_OWN):
            return Event.objects.filter(organizer=user)
        return Event.objects.none()


class EventProgramView(EventUpdate):
    """``PUT /api/event/<id>/program/``: riscrive il programma della serata.

    Corpo ``{"program": [{"time": "22:00", "title": "...", "text": "..."}, ...]}``,
    nell'ordine voluto; risponde con la lista salvata. Stessi permessi della modifica
    dell'evento (EventUpdate) e stesso blocco sugli eventi conclusi o archiviati.
    """

    http_method_names = ['put', 'options']

    def update(self, request, *args, **kwargs):
        event = self.get_object()
        if event.status in ('CONCLUDED', 'ARCHIVED'):
            return Response(
                {'detail': 'Non è possibile modificare un evento concluso o archiviato.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = EventProgramSerializer(data=request.data, context={'event': event, 'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        # bulk_create non manda post_save: la vetrina in cache va svuotata qui
        from vetrina import services as vetrina_services
        vetrina_services.invalidate()
        items = event.program_items.all()
        return Response({'program': EventProgramItemSerializer(items, many=True).data})


class EventDetail(generics.RetrieveAPIView):
    serializer_class = EventSerializer
    permission_classes = [EventPermission]
    queryset = Event.objects.all()


class EventForceStatusView(APIView):
    """Admin-only endpoint to force-change event status without validation."""
    permission_classes = [HasAppPermission]
    required_permission = Perms.EVENTS_OVERRIDE_STATUS

    def patch(self, request, pk):
        event = get_object_or_404(Event, pk=pk)
        new_status = request.data.get('status')
        valid_statuses = [c[0] for c in Event.STATUS_CHOICES]
        if new_status not in valid_statuses:
            return Response(
                {"error": f"Stato non valido. Valori ammessi: {valid_statuses}"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        event.status = new_status
        event.save(update_fields=['status'])
        return Response(EventSerializer(event).data)


# ---------------------------------------------------------------------------
# User / Auth views
# ---------------------------------------------------------------------------

class CreateUserView(generics.CreateAPIView):
    queryset = User.objects.all()
    serializer_class = RegisterSerializer
    permission_classes = [AllowAny]

    throttle_classes = [RegisterIP]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        from rest_framework_simplejwt.tokens import RefreshToken
        refresh = RefreshToken.for_user(user)
        return Response({
            'user': RegisterSerializer(user).data,
            'access': str(refresh.access_token),
            'refresh': str(refresh),
            'onboarding_completed': user.onboarding_completed,
        }, status=status.HTTP_201_CREATED)


class OnboardingView(generics.UpdateAPIView):
    serializer_class = OnboardingSerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ['patch']

    def get_object(self):
        return self.request.user


class UserProfileView(generics.RetrieveUpdateAPIView):
    serializer_class = ProfiloSerializer
    permission_classes = [IsAuthenticated]

    def get_object(self):
        return self.request.user


# ---------------------------------------------------------------------------
# Role / Permission views
# ---------------------------------------------------------------------------

class RoleListCreate(generics.ListCreateAPIView):
    queryset = Role.objects.all()
    serializer_class = RoleSerializer
    permission_classes = [HasAppPermission]
    required_permission = Perms.ROLES_VIEW

    def perform_create(self, serializer):
        if self.request.user.has_app_permission(Perms.ROLES_CREATE):
            serializer.save()
        else:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Non hai il permesso di creare ruoli.")


class RoleDetail(generics.RetrieveUpdateDestroyAPIView):
    queryset = Role.objects.all()
    serializer_class = RoleSerializer
    permission_classes = [HasAppPermission]
    required_permission = Perms.ROLES_VIEW

    def perform_update(self, serializer):
        if self.request.user.has_app_permission(Perms.ROLES_EDIT):
            serializer.save()
        else:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Non hai il permesso di modificare ruoli.")

    def perform_destroy(self, instance):
        if not self.request.user.has_app_permission(Perms.ROLES_DELETE):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Non hai il permesso di eliminare ruoli.")
        if not instance.is_deletable:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Questo ruolo non può essere eliminato.")
        instance.delete()


class PermissionCategoryList(generics.ListAPIView):
    queryset = PermissionCategory.objects.all()
    serializer_class = PermissionCategorySerializer
    permission_classes = [IsAuthenticated]


# ---------------------------------------------------------------------------
# User management views
# ---------------------------------------------------------------------------

class UserList(generics.ListAPIView):
    queryset = User.objects.all()
    serializer_class = UserSerializer
    permission_classes = [HasAppPermission]
    required_permission = Perms.USERS_VIEW
    filter_backends = [filters.SearchFilter]
    search_fields = ['username', 'email']


class UserUpdate(generics.UpdateAPIView):
    queryset = User.objects.all()
    serializer_class = RuoliUtenteSerializer
    permission_classes = [HasAppPermission]
    required_permission = Perms.USERS_ASSIGN_ROLES


class AffiliatePagination(PageNumberPagination):
    page_size = 20


class AffiliateList(generics.ListAPIView):
    serializer_class = AffiliateSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = AffiliatePagination
    filter_backends = [filters.SearchFilter]
    search_fields = ['username', 'email']

    def get_queryset(self):
        return User.objects.filter(affiliated_to=self.request.user).order_by('-affiliation_date')


# ---------------------------------------------------------------------------
# Ticket category views
# ---------------------------------------------------------------------------

class TicketCategoryCreateView(generics.CreateAPIView):
    serializer_class = TicketCategorySerializer
    permission_classes = [IsAuthenticated]

    def perform_create(self, serializer):
        event_id = self.request.data.get('event')
        try:
            event = Event.objects.get(id=event_id)
            if not can_manage_event_tickets(self.request.user, event):
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied("Solo l'organizzatore o chi ha i permessi può aggiungere categorie di biglietti.")
            serializer.save(event=event)
        except Event.DoesNotExist:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Evento non trovato.")


class TicketCategoryUpdateView(generics.UpdateAPIView):
    queryset = TicketCategory.objects.all()
    serializer_class = TicketCategorySerializer
    permission_classes = [IsEventOwnerOrHasPermission]


class TicketCategoryDeleteView(generics.DestroyAPIView):
    queryset = TicketCategory.objects.all()
    serializer_class = TicketCategorySerializer
    permission_classes = [IsEventOwnerOrHasPermission]

    def perform_destroy(self, instance):
        if instance.tickets.count() > 0:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Impossibile eliminare una categoria che ha già venduto biglietti.")
        instance.delete()


# ---------------------------------------------------------------------------
# Ticket views
# ---------------------------------------------------------------------------

class UserTicketsListView(generics.ListAPIView):
    serializer_class = TicketSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Ticket.objects.filter(owner=self.request.user).order_by('-purchase_date')


class TicketDownloadPDFView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        ticket = get_object_or_404(Ticket, pk=pk)

        if not can_access_ticket(request.user, ticket):
            return Response({"error": "Accesso negato"}, status=status.HTTP_403_FORBIDDEN)

        if ticket.status not in Ticket.ACTIVE_STATUSES:
            # Refunded or cancelled: no PDF that would look like a valid ticket
            return Response({"error": "Biglietto non più valido", "code": "ticket_not_valid", "status": ticket.status},
                            status=status.HTTP_410_GONE)
        try:
            buffer = generate_ticket_pdf(ticket)
        except TicketNotValid:
            return Response({"error": "Biglietto non più valido", "code": "ticket_not_valid", "status": ticket.status},
                            status=status.HTTP_410_GONE)
        except Exception:
            traceback.print_exc()
            return Response({"error": "Errore generazione PDF"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        response = HttpResponse(buffer.getvalue(), content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="Ticket_{ticket.ticket_code}.pdf"'
        return response
