from django.contrib import admin, messages

from . import outbox, refunds
from .models import FiscalTitle, GatewayEvent, Order, OrderLine, OutboxEmail, PaymentRecord, Refund, ScanLog, WalletPass


class OrderLineInline(admin.TabularInline):
    model = OrderLine
    extra = 0
    readonly_fields = ['category', 'quantity', 'unit_price_cents', 'holder_names']
    can_delete = False


class PaymentInline(admin.TabularInline):
    model = PaymentRecord
    extra = 0
    readonly_fields = ['provider', 'payment_intent_id', 'amount_cents', 'refunded_cents', 'kind', 'created_at']
    can_delete = False


class RefundInline(admin.TabularInline):
    model = Refund
    extra = 0
    readonly_fields = ['amount_cents', 'status', 'source', 'reason', 'provider_refund_id', 'error', 'created_by', 'created_at']
    exclude = ['tickets']
    can_delete = False


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = ['reference', 'event', 'buyer_email', 'status', 'total_cents', 'refunded_cents', 'payment_provider', 'created_at']
    list_filter = ['status', 'payment_provider', 'event']
    search_fields = ['reference', 'buyer_email', 'public_id', 'stripe_payment_intent_id', 'stripe_checkout_session_id',
                     'tickets__holder_name']
    readonly_fields = [f.name for f in Order._meta.fields]
    inlines = [OrderLineInline, PaymentInline, RefundInline]
    actions = ['refund_in_full', 'resend_tickets_email']

    @admin.action(description='Rimborsa per intero (Stripe) e annulla i biglietti')
    def refund_in_full(self, request, queryset):
        for order in queryset:
            try:
                refunds.refund_order(order, request.user, reason='Rimborso dall\'admin')
                self.message_user(request, f'{order.reference}: rimborsato.', messages.SUCCESS)
            except refunds.RefundError as exc:
                self.message_user(request, f'{order.reference}: {exc.message}', messages.ERROR)

    @admin.action(description='Reinvia l\'email con i biglietti')
    def resend_tickets_email(self, request, queryset):
        for order in queryset:
            try:
                outbox.resend_order_tickets(order)
                self.message_user(request, f'{order.reference}: email in coda.', messages.SUCCESS)
            except outbox.PermanentEmailError as exc:
                self.message_user(request, f'{order.reference}: {exc}', messages.ERROR)


@admin.register(PaymentRecord)
class PaymentRecordAdmin(admin.ModelAdmin):
    list_display = ['payment_intent_id', 'order', 'kind', 'amount_cents', 'refunded_cents', 'created_at']
    list_filter = ['kind', 'provider']
    search_fields = ['payment_intent_id', 'order__reference']
    readonly_fields = [f.name for f in PaymentRecord._meta.fields]
    actions = ['refund_duplicate']

    @admin.action(description='Rimborsa questo pagamento doppio/tardivo')
    def refund_duplicate(self, request, queryset):
        for payment in queryset:
            try:
                refunds.refund_payment_record(payment, request.user)
                self.message_user(request, f'{payment.payment_intent_id}: rimborsato.', messages.SUCCESS)
            except refunds.RefundError as exc:
                self.message_user(request, f'{payment.payment_intent_id}: {exc.message}', messages.ERROR)


@admin.register(Refund)
class RefundAdmin(admin.ModelAdmin):
    list_display = ['order', 'amount_cents', 'status', 'source', 'created_by', 'created_at']
    list_filter = ['status', 'source']
    readonly_fields = [f.name for f in Refund._meta.fields]


@admin.register(OutboxEmail)
class OutboxEmailAdmin(admin.ModelAdmin):
    list_display = ['kind', 'to', 'status', 'attempts', 'next_attempt_at', 'sent_at', 'last_error']
    list_filter = ['status', 'kind']
    search_fields = ['to', 'order__reference']
    readonly_fields = ['error_log', 'provider_message_id', 'created_at', 'sent_at']
    actions = ['retry_now']

    @admin.action(description='Riprova subito')
    def retry_now(self, request, queryset):
        from django.utils import timezone
        n = queryset.exclude(status=OutboxEmail.STATUS_SENT).update(
            status=OutboxEmail.STATUS_PENDING, next_attempt_at=timezone.now(), attempts=0, locked_until=None)
        self.message_user(request, f'{n} email rimesse in coda.')


@admin.register(WalletPass)
class WalletPassAdmin(admin.ModelAdmin):
    list_display = ['ticket', 'desired_state', 'synced_state', 'attempts', 'next_attempt_at', 'last_error']
    list_filter = ['desired_state', 'synced_state']


@admin.register(FiscalTitle)
class FiscalTitleAdmin(admin.ModelAdmin):
    list_display = ['ticket', 'mode', 'status', 'printed_at', 'printed_by', 'provider_id', 'attempts', 'last_error']
    list_filter = ['mode', 'status']


@admin.register(ScanLog)
class ScanLogAdmin(admin.ModelAdmin):
    list_display = ['scanned_at', 'event', 'code', 'result', 'offline', 'device_id', 'user']
    list_filter = ['result', 'offline', 'event']
    search_fields = ['code', 'device_id']


@admin.register(GatewayEvent)
class GatewayEventAdmin(admin.ModelAdmin):
    list_display = ['provider', 'event_type', 'event_id', 'received_at']
    list_filter = ['provider', 'event_type']
