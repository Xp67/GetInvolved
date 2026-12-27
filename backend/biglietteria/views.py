import logging

from django.conf import settings
from django.core import signing
from django.db.models import Q
from django.http import HttpResponse, HttpResponseRedirect
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Event, Ticket
from api.services.ticket_pdf import generate_tickets_pdf

from . import booking, checkin, fiscale, links, outbox, refunds, services, stats, wallet
from .availability import offer
from .models import Order, PaymentRecord
from .payments import PaymentError, provider_name
from .permissions import can_refund, can_scan, can_view_sales
from .serializers import (
    CheckoutSerializer, FiscalTitleSerializer, OrderSerializer, OrganizerOrderSerializer,
    RefundRequestSerializer, RefundSerializer, ScanSerializer, SyncSerializer,
)
from .utils import event_end, event_start, local_datetime, to_cents

logger = logging.getLogger(__name__)


def _error(code, detail, http_status, **extra):
    return Response({'code': code, 'detail': detail, **extra}, status=http_status)


def _forbidden():
    return _error('forbidden', 'Permesso negato.', status.HTTP_403_FORBIDDEN)


def _pdf_response(tickets, filename, inline=True):
    response = HttpResponse(generate_tickets_pdf(tickets).getvalue(), content_type='application/pdf')
    response['Content-Disposition'] = f'{"inline" if inline else "attachment"}; filename="{filename}"'
    response['Cache-Control'] = 'private, no-store'
    return response


def _order_tickets(order):
    return list(order.tickets.filter(status__in=Ticket.ACTIVE_STATUSES)
                .select_related('category__event', 'owner', 'order').order_by('id'))


# --- Public / buyer -------------------------------------------------------------

class ConfigView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        provider = provider_name()
        return Response({
            'payment_provider': provider,
            # Same browser flow with both gateways: Stripe.js Payment Element on a PaymentIntent
            'payment_flow': 'elements',
            'stripe_publishable_key': settings.STRIPE_PUBLISHABLE_KEY,
            'currency': settings.BIGLIETTERIA_CURRENCY,
            'wallet_available': wallet.is_active(),
            'titolo_fiscale_mode': fiscale.get_backend().mode,
            'reservation_minutes': settings.BIGLIETTERIA_RESERVATION_MINUTES,
            'booking_attivo': booking.attivo(),
            # --- add-on documenti ---
            **_config_documenti(),
            # --- fine add-on documenti ---
        })


def _config_documenti():
    """Bonifico al checkout (app bonifici) e fattura (app fatture): cosa può offrire il sito."""
    from bonifici.services import config_pubblica
    return {**config_pubblica(), 'fattura_richiedibile': True}


def _sale_start(entry):
    if entry['state'] != 'not_started':
        return None
    c = entry['category']
    start = local_datetime(c.sale_start_date, c.sale_start_time)
    return start.isoformat() if start else None


class EventOfferView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id, status='PUBLISHED')
        entries, capacity_left = offer(event)
        start, end = event_start(event), event_end(event)
        return Response({
            'event': {'id': event.id, 'title': event.title, 'location': event.location,
                      'start': start.isoformat() if start else None, 'end': end.isoformat() if end else None},
            'sales_open': event.status == 'PUBLISHED',
            'max_tickets_per_order': event.max_tickets_per_order,
            'sold_out': capacity_left == 0 or not any(e['on_sale'] for e in entries),
            'categories': [{
                'id': e['category'].id,
                'name': e['category'].name,
                'description': e['category'].description,
                'price_cents': to_cents(e['category'].price),
                'tier_group': e['category'].tier_group,
                'sort_order': e['category'].sort_order,
                'on_sale': e['on_sale'],
                'state': e['state'],
                'remaining': e['remaining'],
                # When a band that has not opened yet goes on sale ("In vendita dal ...")
                'sale_start': _sale_start(e),
                # 'door' = prenoti ora e paghi all'ingresso (Abbonamento Booking)
                'payment_mode': booking.modalita_effettiva(e['category']),
            } for e in entries],
        })


class CheckoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        s = CheckoutSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        data = s.validated_data
        items = [services.ItemRequest(category_id=i['category'], quantity=i['quantity'], holder_names=i['holder_names'])
                 for i in data['items']]
        # --- add-on documenti ---
        # Dati per la fattura chiesti al checkout (app fatture): controllati prima di
        # riservare i posti, salvati con l'ordine.
        dati_fattura = None
        if request.data.get('fattura'):
            from fatture.services import DatiFatturaSerializer
            fs = DatiFatturaSerializer(data=request.data['fattura'])
            if not fs.is_valid():
                return Response({'code': 'fattura_non_valida', 'detail': 'Controlla i dati per la fattura.',
                                 'fattura': fs.errors}, status=status.HTTP_400_BAD_REQUEST)
            dati_fattura = fs.validated_data
        # --- fine add-on documenti ---
        try:
            order, created = services.create_order(request.user, data['event'], items, data['idempotency_key'],
                                                   codice_pr=data['codice_pr'], metodo=data['metodo'])
        except services.CheckoutError as exc:
            return Response(exc.as_dict(), status=exc.status)
        if dati_fattura and created:
            from fatture.services import salva_dati
            salva_dati(order, dati_fattura)

        try:
            payment = services.start_payment(order) if created else services.resume_payment(order)
        except PaymentError:
            return _error('payment_unavailable', 'Pagamento non disponibile, riprova tra poco.', status.HTTP_502_BAD_GATEWAY)
        order.refresh_from_db()
        return Response({'order': OrderSerializer(order).data, 'payment': payment},
                        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class MyOrdersView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        orders = Order.objects.filter(buyer=request.user).select_related('event').prefetch_related('lines__category', 'tickets__category')
        return Response(OrderSerializer(orders, many=True).data)


class MyOrderDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        order = get_object_or_404(Order, public_id=public_id, buyer=request.user)
        return Response(OrderSerializer(order).data)


class MyOrderPaymentView(APIView):
    """Payment page again for a pending order (e.g. the tab was closed)."""
    permission_classes = [IsAuthenticated]

    def post(self, request, public_id):
        order = get_object_or_404(Order, public_id=public_id, buyer=request.user)
        if not order.is_reserving:
            return _error('not_pending', 'L\'ordine non è più in attesa di pagamento.', status.HTTP_409_CONFLICT,
                          status=order.status)
        try:
            payment = services.resume_payment(order)
        except PaymentError:
            return _error('payment_unavailable', 'Pagamento non disponibile, riprova tra poco.', status.HTTP_502_BAD_GATEWAY)
        return Response({'order': OrderSerializer(order).data, 'payment': payment})


class MyOrderCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, public_id):
        order = get_object_or_404(Order, public_id=public_id, buyer=request.user)
        if order.status == Order.STATUS_BOOKED:
            order, cancelled = booking.cancel_booking(order)
            if not cancelled:
                return _error('already_used', 'Un biglietto della prenotazione è già entrato: chiedi all\'organizzatore.',
                              status.HTTP_409_CONFLICT, status=order.status)
            return Response(OrderSerializer(order).data)
        order, cancelled = services.cancel_order(order)
        if not cancelled:
            return _error('not_pending', 'L\'ordine non è in attesa di pagamento.', status.HTTP_409_CONFLICT,
                          status=order.status)
        return Response(OrderSerializer(order).data)


class MyOrderPdfView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        order = get_object_or_404(Order, public_id=public_id, buyer=request.user)
        tickets = _order_tickets(order)
        if not tickets:
            return _error('no_tickets', 'Nessun biglietto valido in questo ordine.', status.HTTP_404_NOT_FOUND)
        return _pdf_response(tickets, f'biglietti-{order.reference}.pdf', inline=request.GET.get('download') != '1')


class SignedOrderPdfView(APIView):
    """Link in the email: no login, the signature is the authorisation."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, token):
        try:
            public_id = links.read_order_pdf_token(token)
        except signing.BadSignature:
            return HttpResponse('Link non valido o scaduto.', status=404, content_type='text/plain; charset=utf-8')
        order = get_object_or_404(Order, public_id=public_id)
        tickets = _order_tickets(order)
        if not tickets:
            return HttpResponse('Nessun biglietto valido in questo ordine.', status=404, content_type='text/plain; charset=utf-8')
        return _pdf_response(tickets, f'biglietti-{order.reference}.pdf')


def _wallet_answer(ticket):
    try:
        return Response({'available': True, 'save_url': wallet.save_url_for(ticket)})
    except wallet.WalletInactive as exc:
        return Response({'available': False, 'code': str(exc) or 'addon_inactive'}, status=status.HTTP_403_FORBIDDEN)
    except wallet.WalletUnavailable:
        return Response({'available': True, 'code': 'wallet_unavailable', 'detail': 'Google Wallet non risponde, riprova più tardi.'},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)


class TicketWalletView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, ticket_code):
        ticket = get_object_or_404(Ticket.objects.select_related('category__event', 'order', 'owner'),
                                   ticket_code=ticket_code, owner=request.user)
        return _wallet_answer(ticket)


class SignedWalletView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, token):
        try:
            code = links.read_wallet_token(token)
        except signing.BadSignature:
            return HttpResponse('Link non valido o scaduto.', status=404, content_type='text/plain; charset=utf-8')
        ticket = get_object_or_404(Ticket.objects.select_related('category__event', 'order', 'owner'), ticket_code=code)
        try:
            return HttpResponseRedirect(wallet.save_url_for(ticket))
        except wallet.WalletInactive:
            return HttpResponse('Google Wallet non disponibile per questo biglietto. Usa il PDF allegato all\'email.',
                                status=404, content_type='text/plain; charset=utf-8')
        except wallet.WalletUnavailable:
            return HttpResponse('Google Wallet non risponde in questo momento: riprova tra qualche minuto. '
                                'Il biglietto PDF resta valido.', status=503, content_type='text/plain; charset=utf-8')


# --- Organizer ------------------------------------------------------------------

class BookingStatusView(APIView):
    """Stato dell'Abbonamento Booking per il pannello (banner grace/locked con la CTA, §17.2)."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not request.user.is_staff_member:
            return _forbidden()
        return Response(booking.stato())


class OrdersPagination(PageNumberPagination):
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 200


class EventOrdersView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        if not (can_view_sales(request.user, event) or can_refund(request.user, event)):
            return _forbidden()
        orders = Order.objects.filter(event=event).select_related('buyer', 'event').prefetch_related(
            'lines__category', 'tickets__category', 'payments', 'refunds__tickets')
        if request.GET.get('status'):
            orders = orders.filter(status__in=request.GET['status'].split(','))
        q = (request.GET.get('q') or '').strip()
        if q:
            orders = orders.filter(Q(reference__iexact=q) | Q(buyer_email__icontains=q)
                                   | Q(tickets__holder_name__icontains=q)).distinct()
        paginator = OrdersPagination()
        page = paginator.paginate_queryset(orders, request, view=self)
        return paginator.get_paginated_response(OrganizerOrderSerializer(page, many=True).data)


def _organizer_order(request, public_id, check):
    order = get_object_or_404(Order.objects.select_related('event'), public_id=public_id)
    if not check(request.user, order.event):
        return order, _forbidden()
    return order, None


class OrganizerOrderDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        order, denied = _organizer_order(request, public_id, lambda u, e: can_view_sales(u, e) or can_refund(u, e))
        return denied or Response(OrganizerOrderSerializer(order).data)


class OrderRefundView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, public_id):
        order, denied = _organizer_order(request, public_id, can_refund)
        if denied:
            return denied
        s = RefundRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            refund = refunds.refund_order(order, request.user, ticket_codes=d.get('ticket_codes') or None,
                                          amount_cents=d.get('amount_cents'), reason=d.get('reason', ''))
        except refunds.RefundError as exc:
            return Response(exc.as_dict(), status=exc.status)
        order.refresh_from_db()
        return Response({'refund': RefundSerializer(refund).data, 'order': OrganizerOrderSerializer(order).data})


class PaymentRefundView(APIView):
    """Refund a double or late payment in full."""
    permission_classes = [IsAuthenticated]

    def post(self, request, payment_id):
        payment = get_object_or_404(PaymentRecord.objects.select_related('order__event'), pk=payment_id)
        if not can_refund(request.user, payment.order.event):
            return _forbidden()
        try:
            refund = refunds.refund_payment_record(payment, request.user, reason=request.data.get('reason') or 'Pagamento doppio')
        except refunds.RefundError as exc:
            return Response(exc.as_dict(), status=exc.status)
        return Response({'refund': RefundSerializer(refund).data})


class OrderResendEmailView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, public_id):
        order = get_object_or_404(Order.objects.select_related('event'), public_id=public_id)
        if not (order.buyer_id == request.user.id or can_refund(request.user, order.event)
                or can_view_sales(request.user, order.event)):
            return _forbidden()
        try:
            email = outbox.resend_order_tickets(order)
        except outbox.PermanentEmailError as exc:
            return _error('no_tickets', str(exc), status.HTTP_409_CONFLICT)
        return Response({'queued': True, 'email_id': email.id}, status=status.HTTP_202_ACCEPTED)


class TicketVoidView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, ticket_code):
        ticket = get_object_or_404(Ticket.objects.select_related('category__event'), ticket_code=ticket_code)
        if not can_refund(request.user, ticket.category.event):
            return _forbidden()
        try:
            ticket = refunds.void_ticket(ticket, request.user, reason=request.data.get('reason', ''))
        except refunds.RefundError as exc:
            return Response(exc.as_dict(), status=exc.status)
        return Response(checkin.ticket_payload(ticket))


class EventStatsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        if not can_view_sales(request.user, event):
            return _forbidden()
        return Response(stats.event_stats(event))


class EventPaymentIssuesView(APIView):
    """Payments to refund (duplicate/late): who can refund them must see them."""
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        if not (can_refund(request.user, event) or can_view_sales(request.user, event)):
            return _forbidden()
        return Response({'payment_issues': stats.payment_issues(event)})


# --- Scanner --------------------------------------------------------------------

def _scanner_event(request, event_id):
    event = get_object_or_404(Event, pk=event_id)
    return event, (None if can_scan(request.user, event) else _forbidden())


class ScannerTicketListView(APIView):
    """Everything the phone needs to work offline."""
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        tickets = Ticket.objects.filter(category__event=event).select_related('category', 'owner', 'order', 'fiscal_title')
        since = request.GET.get('since')
        if since:
            from django.utils.dateparse import parse_datetime
            since_dt = parse_datetime(since)
            if since_dt:
                tickets = tickets.filter(updated_at__gt=since_dt)
        return Response({
            'event': {'id': event.id, 'title': event.title},
            'server_time': timezone.now().isoformat(),
            'titolo_fiscale_mode': fiscale.get_backend().mode,
            'tickets': [checkin.ticket_payload(t) for t in tickets.order_by('id')],
        })


SCAN_HTTP_STATUS = {
    'ok': status.HTTP_200_OK,
    'already_used': status.HTTP_409_CONFLICT,
    'conflict': status.HTTP_409_CONFLICT,
    'void': status.HTTP_409_CONFLICT,
    'refunded': status.HTTP_409_CONFLICT,
    'wrong_event': status.HTTP_409_CONFLICT,
    'not_found': status.HTTP_404_NOT_FOUND,
}


class ScannerCheckInView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        s = ScanSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        # client_scan_id (optional): the phone reuses it if this request times out and the scan
        # goes into the offline queue, so the later sync replays it instead of a false conflict.
        result = checkin.check_in(event.id, s.validated_data['ticket_code'], request.user,
                                  device_id=str(request.data.get('device_id', '') or ''),
                                  client_scan_id=str(request.data.get('client_scan_id', '') or ''))
        return Response(result, status=SCAN_HTTP_STATUS[result['result']])


class ScannerSearchView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        q = (request.GET.get('q') or '').strip()
        if len(q) < 2:
            return _error('query_too_short', 'Scrivi almeno 2 lettere.', status.HTTP_400_BAD_REQUEST)
        tickets = Ticket.objects.filter(category__event=event).filter(
            Q(holder_name__icontains=q) | Q(owner__first_name__icontains=q) | Q(owner__last_name__icontains=q)
            | Q(owner__email__icontains=q) | Q(order__reference__iexact=q)
        ).select_related('category', 'owner', 'order', 'fiscal_title').order_by('holder_name')[:50]
        return Response({'results': [checkin.ticket_payload(t) for t in tickets]})


class ScannerSyncView(APIView):
    """Scans made offline, sent in a batch when the network is back."""
    permission_classes = [IsAuthenticated]

    def post(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        s = SyncSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        device_id = s.validated_data['device_id']
        results = []
        # Oldest first, so the first entry wins
        for scan in sorted(s.validated_data['scans'], key=lambda x: x['scanned_at']):
            r = checkin.check_in(event.id, scan['ticket_code'], request.user, scanned_at=scan['scanned_at'],
                                 offline=True, device_id=device_id, client_scan_id=scan['client_scan_id'])
            results.append({'client_scan_id': scan['client_scan_id'], 'ticket_code': scan['ticket_code'], **r})
        summary = {}
        for r in results:
            summary[r['result']] = summary.get(r['result'], 0) + 1
        return Response({'results': results, 'summary': summary, 'server_time': timezone.now().isoformat()})


class ScannerFiscalView(APIView):
    """Plan B: receipt printed with the register at the door ("titolo battuto")."""
    permission_classes = [IsAuthenticated]

    def post(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        s = ScanSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        code = checkin.parse_code(s.validated_data['ticket_code'])
        ticket = Ticket.objects.filter(ticket_code=code, category__event=event).select_related('category', 'owner', 'order').first() if code else None
        if ticket is None:
            return _error('not_found', 'Biglietto non trovato per questo evento.', status.HTTP_404_NOT_FOUND)
        if ticket.status not in Ticket.ACTIVE_STATUSES:
            return _error(ticket.status, 'Biglietto non valido: niente titolo da battere.', status.HTTP_409_CONFLICT)
        try:
            title = fiscale.get_backend().mark_printed(ticket, request.user)
        except fiscale.AlreadyPrinted as exc:
            return _error('already_printed', 'Titolo già battuto.', status.HTTP_409_CONFLICT,
                          fiscal=FiscalTitleSerializer(exc.title).data)
        except fiscale.FiscalError as exc:
            return _error('fiscal_error', str(exc), status.HTTP_409_CONFLICT)
        return Response({'ticket_code': str(ticket.ticket_code), 'fiscal': FiscalTitleSerializer(title).data})


class ScannerStatsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, event_id):
        event, denied = _scanner_event(request, event_id)
        if denied:
            return denied
        totals = stats.event_stats(event)['totals']
        return Response({k: totals[k] for k in ('sold', 'checked_in', 'not_checked_in', 'fiscal_printed', 'fiscal_to_print',
                                                 'checked_in_without_fiscal')})
