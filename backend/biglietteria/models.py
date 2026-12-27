"""Ticketing models: orders, payments, refunds, outbox email, Wallet passes, fiscal titles, scan log.

Events, ticket categories (price bands) and tickets stay in the `api` app; this app adds
what is needed to sell them.
"""
import secrets
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


def _short_code():
    # Human readable order reference for emails and support (not a secret)
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    return ''.join(secrets.choice(alphabet) for _ in range(8))


class Order(models.Model):
    STATUS_PENDING = 'pending'
    STATUS_PAID = 'paid'
    STATUS_FAILED = 'failed'
    STATUS_EXPIRED = 'expired'
    STATUS_CANCELLED = 'cancelled'
    STATUS_REFUNDED = 'refunded'
    STATUS_PARTIALLY_REFUNDED = 'partially_refunded'
    # Paid after the reservation lapsed and the seats were gone: no tickets, to be refunded
    STATUS_NEEDS_REFUND = 'needs_refund'
    # Abbonamento Booking (biglietteria/booking.py): biglietti emessi, si paga all'ingresso
    STATUS_BOOKED = 'booked'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'In attesa di pagamento'),
        (STATUS_PAID, 'Pagato'),
        (STATUS_FAILED, 'Pagamento fallito'),
        (STATUS_EXPIRED, 'Scaduto'),
        (STATUS_CANCELLED, 'Annullato dal cliente'),
        (STATUS_REFUNDED, 'Rimborsato'),
        (STATUS_PARTIALLY_REFUNDED, 'Rimborsato in parte'),
        (STATUS_NEEDS_REFUND, 'Pagato senza posti: da rimborsare'),
        (STATUS_BOOKED, 'Prenotato: si paga all\'ingresso'),
    ]
    # Statuses in which money was taken
    PAID_STATUSES = (STATUS_PAID, STATUS_PARTIALLY_REFUNDED, STATUS_REFUNDED, STATUS_NEEDS_REFUND)

    PROVIDER_STRIPE = 'stripe'
    PROVIDER_ELEFIX = 'elefix'
    PROVIDER_FREE = 'free'
    PROVIDER_DOOR = 'door'
    # Bonifico bancario (app bonifici): rilevato dall'add-on Open Banking o segnato a mano
    PROVIDER_BONIFICO = 'bonifico'
    PROVIDER_CHOICES = [
        (PROVIDER_STRIPE, 'Stripe con chiavi proprie (sviluppo)'),
        (PROVIDER_ELEFIX, 'Stripe Connect via ELEFIX'),
        (PROVIDER_FREE, 'Gratuito'),
        (PROVIDER_DOOR, 'Pagamento all\'ingresso (Abbonamento Booking)'),
        (PROVIDER_BONIFICO, 'Bonifico bancario'),
    ]

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    reference = models.CharField(max_length=12, unique=True, default=_short_code, editable=False)
    buyer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='ticket_orders')
    buyer_email = models.EmailField()
    event = models.ForeignKey('api.Event', on_delete=models.PROTECT, related_name='ticket_orders')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)

    currency = models.CharField(max_length=3, default='eur')
    subtotal_cents = models.PositiveIntegerField(default=0)
    discount_cents = models.PositiveIntegerField(default=0)
    total_cents = models.PositiveIntegerField(default=0)
    refunded_cents = models.PositiveIntegerField(default=0)

    # PR programme hook (see biglietteria.pr.resolve_codice_pr)
    codice_pr = models.CharField(max_length=30, blank=True, default='')
    pr_reference = models.CharField(max_length=100, blank=True, default='')

    # Client-generated key: retrying the same checkout returns the same order
    idempotency_key = models.CharField(max_length=80)

    payment_provider = models.CharField(max_length=10, choices=PROVIDER_CHOICES, default=PROVIDER_STRIPE)
    stripe_payment_intent_id = models.CharField(max_length=255, blank=True, default='', db_index=True)
    last_payment_error = models.TextField(blank=True, default='')

    expires_at = models.DateTimeField()
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [
            models.UniqueConstraint(fields=['buyer', 'idempotency_key'], name='biglietteria_order_idempotency'),
        ]

    def __str__(self):
        return f'Ordine {self.reference} · {self.buyer_email} · {self.status}'

    @property
    def quantity(self):
        return sum(line.quantity for line in self.lines.all())

    @property
    def is_reserving(self):
        return self.status == self.STATUS_PENDING and self.expires_at > timezone.now()

    @property
    def is_door_booking(self):
        return self.payment_provider == self.PROVIDER_DOOR and self.status == self.STATUS_BOOKED

    @property
    def refundable_cents(self):
        return max(self.total_cents - self.refunded_cents, 0)


class OrderLine(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='lines')
    category = models.ForeignKey('api.TicketCategory', on_delete=models.PROTECT, related_name='order_lines')
    quantity = models.PositiveIntegerField()
    unit_price_cents = models.PositiveIntegerField()
    # One name per ticket, in order
    holder_names = models.JSONField(default=list, blank=True)

    def __str__(self):
        return f'{self.quantity} × {self.category.name}'

    @property
    def total_cents(self):
        return self.quantity * self.unit_price_cents


class PaymentRecord(models.Model):
    """One row per payment confirmed by the gateway. More than one for an order = double payment."""
    KIND_PRIMARY = 'primary'
    KIND_DUPLICATE = 'duplicate'
    KIND_LATE = 'late'
    KIND_CHOICES = [
        (KIND_PRIMARY, 'Pagamento dell\'ordine'),
        (KIND_DUPLICATE, 'Pagamento doppio: da rimborsare'),
        (KIND_LATE, 'Pagamento tardivo senza posti: da rimborsare'),
    ]
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name='payments')
    provider = models.CharField(max_length=10, choices=Order.PROVIDER_CHOICES)
    payment_intent_id = models.CharField(max_length=255, unique=True)
    amount_cents = models.PositiveIntegerField()
    refunded_cents = models.PositiveIntegerField(default=0)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES, default=KIND_PRIMARY)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f'{self.payment_intent_id} · {self.amount_cents / 100:.2f} · {self.kind}'

    @property
    def needs_refund(self):
        return self.kind != self.KIND_PRIMARY and self.refunded_cents < self.amount_cents


class GatewayEvent(models.Model):
    """Webhook deliveries already processed, so a retried delivery does nothing twice."""
    provider = models.CharField(max_length=10)
    event_id = models.CharField(max_length=255)
    event_type = models.CharField(max_length=100)
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['provider', 'event_id'], name='biglietteria_gateway_event_once'),
        ]


class Refund(models.Model):
    STATUS_PENDING = 'pending'
    STATUS_SUCCEEDED = 'succeeded'
    STATUS_FAILED = 'failed'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'In corso'),
        (STATUS_SUCCEEDED, 'Riuscito'),
        (STATUS_FAILED, 'Fallito'),
    ]
    SOURCE_ORGANIZER = 'organizer'
    SOURCE_GATEWAY = 'gateway'
    SOURCE_CHOICES = [
        (SOURCE_ORGANIZER, 'Chiesto dall\'organizzatore'),
        (SOURCE_GATEWAY, 'Fatto dalla dashboard di pagamento'),
    ]

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name='refunds')
    payment = models.ForeignKey(PaymentRecord, null=True, blank=True, on_delete=models.PROTECT, related_name='refunds')
    amount_cents = models.PositiveIntegerField()
    # Tickets cancelled by this refund (empty = amount only, tickets stay valid)
    tickets = models.ManyToManyField('api.Ticket', blank=True, related_name='refunds')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING)
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default=SOURCE_ORGANIZER)
    reason = models.CharField(max_length=255, blank=True, default='')
    provider_refund_id = models.CharField(max_length=255, blank=True, default='')
    error = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f'Rimborso {self.amount_cents / 100:.2f} · {self.order.reference} · {self.status}'


class OutboxEmail(models.Model):
    """Emails to send. Written in the same transaction as the event that causes them,
    sent later by `manage.py send_outbox`."""
    KIND_ORDER_TICKETS = 'order_tickets'
    KIND_ORDER_NO_CAPACITY = 'order_no_capacity'
    # Reset della password (api/account_tokens.py): il link si crea all'invio.
    KIND_PASSWORD_RESET = 'password_reset'
    KIND_CHOICES = [
        (KIND_ORDER_TICKETS, 'Biglietti dell\'ordine'),
        (KIND_ORDER_NO_CAPACITY, 'Pagamento arrivato a posti esauriti'),
        (KIND_PASSWORD_RESET, 'Reimpostazione della password'),
    ]
    STATUS_PENDING = 'pending'
    STATUS_SENDING = 'sending'
    STATUS_SENT = 'sent'
    STATUS_FAILED = 'failed'
    STATUS_SKIPPED = 'skipped'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'Da inviare'),
        (STATUS_SENDING, 'In invio'),
        (STATUS_SENT, 'Inviata'),
        (STATUS_FAILED, 'Fallita definitivamente'),
        (STATUS_SKIPPED, 'Non inviata (staging)'),
    ]

    kind = models.CharField(max_length=30, choices=KIND_CHOICES)
    to = models.EmailField()
    order = models.ForeignKey(Order, null=True, blank=True, on_delete=models.CASCADE, related_name='emails')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now, db_index=True)
    last_attempt_at = models.DateTimeField(null=True, blank=True, db_index=True)
    locked_until = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True, default='')
    # [{"at": iso, "error": "..."}], newest last
    error_log = models.JSONField(default=list, blank=True)
    provider_message_id = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f'{self.kind} → {self.to} · {self.status}'


class WalletPass(models.Model):
    """Google Wallet pass of a ticket, kept in step with the ELEFIX add-on."""
    STATE_ACTIVE = 'ACTIVE'
    STATE_INACTIVE = 'INACTIVE'
    STATE_COMPLETED = 'COMPLETED'
    STATE_EXPIRED = 'EXPIRED'
    STATE_CHOICES = [(s, s) for s in (STATE_ACTIVE, STATE_INACTIVE, STATE_COMPLETED, STATE_EXPIRED)]

    ticket = models.OneToOneField('api.Ticket', on_delete=models.CASCADE, related_name='wallet_pass')
    object_id = models.CharField(max_length=255, blank=True, default='')
    save_url = models.URLField(max_length=2000, blank=True, default='')
    # What the pass should be / what the add-on last confirmed
    desired_state = models.CharField(max_length=10, choices=STATE_CHOICES, default=STATE_ACTIVE)
    synced_state = models.CharField(max_length=10, blank=True, default='')
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now, db_index=True)
    last_error = models.TextField(blank=True, default='')
    # The add-on refused the data (400/409/401): no automatic retry until someone looks
    rejected = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def needs_sync(self):
        return not self.rejected and (not self.object_id or self.synced_state != self.desired_state)

    def __str__(self):
        return f'Wallet {self.ticket.ticket_code} · {self.synced_state or "da creare"}'


class FiscalTitle(models.Model):
    """Fiscal ticket (SIAE titolo di accesso) of one of our tickets. Never affects ticket validity."""
    MODE_REGISTRATORE = 'registratore'
    MODE_PROVIDER = 'provider'
    MODE_CHOICES = [
        (MODE_REGISTRATORE, 'Piano B: registratore all\'ingresso'),
        (MODE_PROVIDER, 'Piano A: provider certificato'),
    ]
    STATUS_TO_PRINT = 'to_print'
    STATUS_PRINTED = 'printed'
    STATUS_PENDING = 'pending'
    STATUS_ISSUED = 'issued'
    STATUS_ERROR = 'error'
    STATUS_CANCELLED = 'cancelled'
    STATUS_CHOICES = [
        (STATUS_TO_PRINT, 'Da battere all\'ingresso'),
        (STATUS_PRINTED, 'Titolo battuto'),
        (STATUS_PENDING, 'Da chiedere al provider'),
        (STATUS_ISSUED, 'Emesso dal provider'),
        (STATUS_ERROR, 'Errore dal provider, si riprova'),
        (STATUS_CANCELLED, 'Annullato'),
    ]

    ticket = models.OneToOneField('api.Ticket', on_delete=models.CASCADE, related_name='fiscal_title')
    mode = models.CharField(max_length=15, choices=MODE_CHOICES)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES)
    # Plan B
    printed_at = models.DateTimeField(null=True, blank=True)
    printed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    # Plan A
    provider_id = models.CharField(max_length=255, blank=True, default='')
    provider_status = models.CharField(max_length=50, blank=True, default='')
    provider_data = models.JSONField(default=dict, blank=True)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now)
    last_error = models.TextField(blank=True, default='')
    issued_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'Titolo {self.ticket.ticket_code} · {self.status}'


class ScanLog(models.Model):
    """Every check-in attempt, online or synced from an offline phone."""
    RESULT_OK = 'ok'
    RESULT_ALREADY_USED = 'already_used'
    RESULT_CONFLICT = 'conflict'
    RESULT_VOID = 'void'
    RESULT_REFUNDED = 'refunded'
    RESULT_NOT_FOUND = 'not_found'
    RESULT_WRONG_EVENT = 'wrong_event'
    RESULT_CHOICES = [(r, r) for r in (
        RESULT_OK, RESULT_ALREADY_USED, RESULT_CONFLICT, RESULT_VOID, RESULT_REFUNDED,
        RESULT_NOT_FOUND, RESULT_WRONG_EVENT,
    )]

    event = models.ForeignKey('api.Event', on_delete=models.CASCADE, related_name='scan_logs')
    ticket = models.ForeignKey('api.Ticket', null=True, blank=True, on_delete=models.CASCADE, related_name='scan_logs')
    code = models.CharField(max_length=100)
    result = models.CharField(max_length=15, choices=RESULT_CHOICES)
    scanned_at = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    offline = models.BooleanField(default=False)
    device_id = models.CharField(max_length=100, blank=True, default='')
    # Unique id of the scan on the phone: a re-sent batch is not counted twice
    client_scan_id = models.CharField(max_length=100, blank=True, default='')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')

    class Meta:
        ordering = ['-scanned_at']
        constraints = [
            models.UniqueConstraint(
                fields=['device_id', 'client_scan_id'], name='biglietteria_scan_once',
                condition=~models.Q(client_scan_id=''),
            ),
        ]
