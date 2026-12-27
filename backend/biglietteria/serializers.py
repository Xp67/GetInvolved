from django.utils import timezone
from rest_framework import serializers

from api.models import Ticket

from .models import FiscalTitle, Order, OrderLine, PaymentRecord, Refund
from .utils import event_end, event_start


class CheckoutItemSerializer(serializers.Serializer):
    category = serializers.IntegerField()
    quantity = serializers.IntegerField(min_value=1, max_value=100)
    holder_names = serializers.ListField(child=serializers.CharField(allow_blank=True, max_length=200), required=False, default=list)


class CheckoutSerializer(serializers.Serializer):
    event = serializers.IntegerField()
    items = CheckoutItemSerializer(many=True, allow_empty=False)
    idempotency_key = serializers.CharField(max_length=80)
    codice_pr = serializers.CharField(max_length=30, required=False, allow_blank=True, default='')
    # 'bonifico' = ordine riservato con causale e scadenza, pagato con un bonifico (app bonifici)
    metodo = serializers.ChoiceField(choices=['carta', 'bonifico'], required=False, default='carta')


class OrderLineSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source='category.name', read_only=True)

    class Meta:
        model = OrderLine
        fields = ['category', 'category_name', 'quantity', 'unit_price_cents', 'holder_names']


class OrderTicketSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source='category.name', read_only=True)
    holder_name = serializers.CharField(source='display_holder_name', read_only=True)

    class Meta:
        model = Ticket
        fields = ['id', 'ticket_code', 'holder_name', 'category', 'category_name', 'status',
                  'unit_price_cents', 'checked_in_at']


class OrderSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source='public_id', read_only=True)
    event = serializers.SerializerMethodField()
    lines = OrderLineSerializer(many=True, read_only=True)
    tickets = OrderTicketSerializer(many=True, read_only=True)
    status_label = serializers.CharField(source='get_status_display', read_only=True)
    # The reservation countdown must not trust the phone clock: the client counts
    # down `expires_in_seconds` from when it receives the response.
    expires_in_seconds = serializers.SerializerMethodField()
    server_time = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = ['id', 'reference', 'status', 'status_label', 'event', 'buyer_email', 'currency',
                  'subtotal_cents', 'discount_cents', 'total_cents', 'refunded_cents', 'codice_pr',
                  'lines', 'tickets', 'expires_at', 'expires_in_seconds', 'server_time',
                  'paid_at', 'created_at', 'last_payment_error', 'payment_provider']

    def _now(self):
        if 'now' not in self.context:
            # One instant for the whole response (also for a list of orders)
            self.context['now'] = timezone.now()
        return self.context['now']

    def get_expires_in_seconds(self, order):
        if order.status != Order.STATUS_PENDING or not order.expires_at:
            return None
        return max(0, int((order.expires_at - self._now()).total_seconds()))

    def get_server_time(self, order):
        return self._now().isoformat()

    def get_event(self, order):
        e = order.event
        start, end = event_start(e), event_end(e)
        return {'id': e.id, 'title': e.title, 'location': e.location,
                'start': start.isoformat() if start else None, 'end': end.isoformat() if end else None}


class PaymentRecordSerializer(serializers.ModelSerializer):
    needs_refund = serializers.BooleanField(read_only=True)

    class Meta:
        model = PaymentRecord
        fields = ['id', 'provider', 'payment_intent_id', 'amount_cents', 'refunded_cents', 'kind', 'needs_refund', 'created_at']


class RefundSerializer(serializers.ModelSerializer):
    tickets = serializers.SerializerMethodField()

    class Meta:
        model = Refund
        fields = ['id', 'amount_cents', 'status', 'source', 'reason', 'tickets', 'error', 'created_at', 'completed_at']

    def get_tickets(self, refund):
        return [str(t.ticket_code) for t in refund.tickets.all()]


class OrganizerOrderSerializer(OrderSerializer):
    buyer = serializers.SerializerMethodField()
    payments = PaymentRecordSerializer(many=True, read_only=True)
    refunds = RefundSerializer(many=True, read_only=True)

    class Meta(OrderSerializer.Meta):
        fields = OrderSerializer.Meta.fields + ['buyer', 'pr_reference', 'payments', 'refunds']

    def get_buyer(self, order):
        u = order.buyer
        return {'id': u.id, 'email': u.email, 'name': (u.get_full_name() or u.username)}


class RefundRequestSerializer(serializers.Serializer):
    ticket_codes = serializers.ListField(child=serializers.UUIDField(), required=False, allow_empty=True)
    amount_cents = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')


class ScanSerializer(serializers.Serializer):
    ticket_code = serializers.CharField(max_length=100)


class SyncScanSerializer(serializers.Serializer):
    ticket_code = serializers.CharField(max_length=100)
    scanned_at = serializers.DateTimeField()
    client_scan_id = serializers.CharField(max_length=100)


class SyncSerializer(serializers.Serializer):
    device_id = serializers.CharField(max_length=100)
    scans = SyncScanSerializer(many=True, allow_empty=True)

    def validate_scans(self, value):
        if len(value) > 2000:
            raise serializers.ValidationError('Massimo 2000 scansioni per lotto.')
        return value


class FiscalTitleSerializer(serializers.ModelSerializer):
    printed_by = serializers.SerializerMethodField()

    class Meta:
        model = FiscalTitle
        fields = ['mode', 'status', 'printed_at', 'printed_by', 'provider_id', 'provider_status', 'issued_at', 'last_error']

    def get_printed_by(self, title):
        u = title.printed_by
        return None if u is None else {'id': u.id, 'name': u.get_full_name() or u.username}
