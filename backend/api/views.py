import traceback

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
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
    UserSerializer, EventSerializer, RoleSerializer,
    PermissionCategorySerializer, AppPermissionSerializer,
    RegisterSerializer, AffiliateSerializer, TicketCategorySerializer,
    TicketSerializer, OnboardingSerializer, AdminOnboardingSerializer,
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


class PublicEventListView(generics.ListAPIView):
    """Public read-only event list for the client home page. Only PUBLISHED events."""
    serializer_class = EventSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        return Event.objects.filter(status='PUBLISHED')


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


class EventDetail(generics.RetrieveAPIView):
    serializer_class = EventSerializer
    permission_classes = [EventPermission]
    queryset = Event.objects.all()


class PublicEventDetailView(generics.RetrieveAPIView):
    """Public read-only event detail for the client. Only PUBLISHED."""
    serializer_class = EventSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        return Event.objects.filter(status='PUBLISHED')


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
    serializer_class = UserSerializer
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
    serializer_class = UserSerializer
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

class TicketPurchaseView(APIView):
    """Free tickets only (price 0). Paid tickets go through /api/biglietteria/checkout/.

    Uses the same order service as the checkout, so capacity, price bands and the
    per-order limit apply here too.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        # --- biglietteria ---
        import uuid
        from biglietteria.services import CheckoutError, ItemRequest, create_order

        category = TicketCategory.objects.filter(id=request.data.get('category')).select_related('event').first()
        if category is None:
            return Response({"error": "Categoria biglietto non trovata."}, status=status.HTTP_400_BAD_REQUEST)
        if category.price > 0:
            return Response({"error": "Biglietto a pagamento: usa il checkout.", "code": "payment_required"},
                            status=status.HTTP_400_BAD_REQUEST)
        user = request.user
        name = request.data.get('holder_name') or f"{user.first_name} {user.last_name}".strip() or user.username
        try:
            order, _ = create_order(user, category.event_id, [ItemRequest(category.id, 1, [name])],
                                    request.data.get('idempotency_key') or f'free:{uuid.uuid4()}')
        except CheckoutError as exc:
            return Response({"error": exc.message, **exc.as_dict()}, status=exc.status)
        ticket = order.tickets.order_by('id').first()
        return Response(TicketSerializer(ticket).data, status=status.HTTP_201_CREATED)
        # --- fine biglietteria ---


class UserTicketsListView(generics.ListAPIView):
    serializer_class = TicketSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return Ticket.objects.filter(owner=self.request.user).order_by('-purchase_date')


class EventTicketsListView(generics.ListAPIView):
    serializer_class = TicketSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        event_id = self.kwargs.get('event_id')
        try:
            event = Event.objects.get(id=event_id)
            if not can_manage_event_tickets(self.request.user, event):
                return Ticket.objects.none()
            return Ticket.objects.filter(category__event=event).order_by('-purchase_date')
        except Event.DoesNotExist:
            return Ticket.objects.none()


class TicketValidationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        # --- biglietteria ---
        # Same check-in as the scanner API (biglietteria.checkin): atomic valid -> used,
        # cancelled and refunded tickets refused, every scan logged.
        from biglietteria.checkin import check_in
        ticket_code = request.data.get('ticket_code')
        ticket_id = request.data.get('ticket_id')

        try:
            if ticket_code:
                ticket = Ticket.objects.get(ticket_code=ticket_code)
            elif ticket_id:
                ticket = Ticket.objects.get(id=ticket_id)
            else:
                return Response({"error": "Identificativo biglietto mancante"}, status=status.HTTP_400_BAD_REQUEST)
        except (Ticket.DoesNotExist, ValueError, DjangoValidationError):
            return Response({"error": "Biglietto non trovato"}, status=status.HTTP_404_NOT_FOUND)

        if not can_manage_event_tickets(request.user, ticket.category.event):
            from biglietteria.permissions import can_scan
            if not can_scan(request.user, ticket.category.event):
                return Response({"error": "Permesso negato"}, status=status.HTTP_403_FORBIDDEN)

        result = check_in(ticket.category.event_id, str(ticket.ticket_code), request.user)
        ticket.refresh_from_db()
        owner_name = ticket.display_holder_name
        if result['result'] == 'ok':
            return Response({
                "message": "Biglietto validato con successo",
                "owner_name": owner_name,
                "category": ticket.category.name,
                "result": "ok",
            }, status=status.HTTP_200_OK)
        if result['result'] in ('already_used', 'conflict'):
            return Response({
                "error": "Biglietto già validato",
                "checked_in_at": ticket.checked_in_at,
                "owner_name": owner_name,
                "result": "already_used",
            }, status=status.HTTP_400_BAD_REQUEST)
        label = {"void": "Biglietto annullato", "refunded": "Biglietto rimborsato"}.get(result['result'], "Biglietto non valido")
        return Response({"error": label, "owner_name": owner_name, "result": result['result']},
                        status=status.HTTP_400_BAD_REQUEST)
        # --- fine biglietteria ---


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


class TicketDownloadGoogleWalletView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        ticket = get_object_or_404(Ticket, pk=pk)

        if not can_access_ticket(request.user, ticket):
            return Response({"error": "Accesso negato"}, status=status.HTTP_403_FORBIDDEN)

        # --- biglietteria ---
        # Passes come from the ELEFIX Google Wallet add-on (biglietteria.wallet), the
        # product no longer signs them itself.
        from biglietteria import wallet
        try:
            url = wallet.save_url_for(ticket)
        except wallet.WalletInactive:
            return Response({"error": "Google Wallet non disponibile", "code": "addon_inactive"},
                            status=status.HTTP_403_FORBIDDEN)
        except wallet.WalletUnavailable:
            return Response({"error": "Google Wallet non risponde, riprova più tardi", "code": "wallet_unavailable"},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return Response({"url": url}, status=status.HTTP_200_OK)
        # --- fine biglietteria ---


# ---------------------------------------------------------------------------
# Admin onboarding
# ---------------------------------------------------------------------------

class AdminOnboardingView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request):
        serializer = AdminOnboardingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.update(request.user, serializer.validated_data)
        return Response({"message": "Onboarding admin completato"}, status=status.HTTP_200_OK)
