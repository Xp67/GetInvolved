"""PR programme: profiles, code history, per-event rules, commissions, payouts.

What a PR can ever see about the sales they bring: numbers only (see docs/PROGRAMMA_PR.md).
The customer data stays on the order; nothing here copies it.
"""
from django.conf import settings
from django.db import models


class PrProfile(models.Model):
    STATUS_ACTIVE = 'active'
    STATUS_SUSPENDED = 'suspended'
    STATUS_CHOICES = [
        (STATUS_ACTIVE, 'Attivo'),
        (STATUS_SUSPENDED, 'Sospeso'),
    ]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='pr_profile')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_ACTIVE, db_index=True)
    suspended_reason = models.CharField(max_length=255, blank=True, default='')
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspended_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                     related_name='+')
    # Regolamento PR accepted when joining
    terms_version = models.CharField(max_length=30)
    terms_accepted_at = models.DateTimeField()
    # Changes of the personal code made by the PR (the automatic code does not count)
    code_changes = models.PositiveIntegerField(default=0)
    show_in_leaderboard = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'profilo PR'
        verbose_name_plural = 'profili PR'

    def __str__(self):
        return f'PR {self.user.affiliate_code} ({self.user_id})'

    @property
    def code(self):
        return self.user.affiliate_code

    @property
    def is_active(self):
        return self.status == self.STATUS_ACTIVE

    @property
    def reference(self):
        # Saved on the order as `pr_reference`
        return f'pr:{self.pk}'


class PrCode(models.Model):
    """Every code a PR ever had. Unique across all PRs, so an old code is never reused."""
    profile = models.ForeignKey(PrProfile, on_delete=models.PROTECT, related_name='codes')
    # Always uppercase (codes.normalize)
    code = models.CharField(max_length=30, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # Set when the PR moves to another code: the code stops working but stays blocked
    retired_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = 'codice PR'
        verbose_name_plural = 'codici PR'

    def __str__(self):
        return self.code


class PrEventRule(models.Model):
    """What the PR programme gives on one event, set by the organizer. No rule = no programme."""
    DISCOUNT_NONE = 'none'
    DISCOUNT_PERCENT = 'percent'
    DISCOUNT_FIXED = 'fixed'
    DISCOUNT_CHOICES = [
        (DISCOUNT_NONE, 'Nessuno sconto (solo attribuzione)'),
        (DISCOUNT_PERCENT, 'Percentuale'),
        (DISCOUNT_FIXED, 'Importo fisso'),
    ]
    SCOPE_TICKET = 'ticket'
    SCOPE_ORDER = 'order'
    SCOPE_CHOICES = [
        (SCOPE_TICKET, 'Per biglietto'),
        (SCOPE_ORDER, 'Per ordine'),
    ]

    event = models.OneToOneField('api.Event', on_delete=models.CASCADE, related_name='pr_rule')
    enabled = models.BooleanField(default=False)

    # --- discount for the customer ---
    discount_type = models.CharField(max_length=10, choices=DISCOUNT_CHOICES, default=DISCOUNT_NONE)
    # Percent (10.00 = 10%) or euros (2.00 = 2 €), depending on discount_type
    discount_value = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    # Fixed discount: per eligible ticket or once per order
    fixed_scope = models.CharField(max_length=10, choices=SCOPE_CHOICES, default=SCOPE_TICKET)
    # Most discount on one order, in cents (0 = no cap)
    max_discount_cents = models.PositiveIntegerField(default=0)
    # Price bands the discount applies to (empty = all)
    discount_categories = models.ManyToManyField('api.TicketCategory', blank=True, related_name='+')
    # Discounted orders per PR code on this event (0 = no cap). Past the cap the code
    # still attributes the sale, without discount (against codes posted on coupon sites).
    max_discounted_orders_per_pr = models.PositiveIntegerField(default=0)

    # --- commission for the PR ---
    commission_cents = models.PositiveIntegerField(default=0)
    # Levels: [{"from_ticket": 11, "commission_cents": 150}, ...]; the n-th ticket sold by
    # a PR on this event earns the highest level with from_ticket <= n
    commission_levels = models.JSONField(default=list, blank=True)
    # Price bands that earn a commission (empty = all)
    commission_categories = models.ManyToManyField('api.TicketCategory', blank=True, related_name='+')

    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name='+')

    class Meta:
        verbose_name = 'regole PR di un evento'
        verbose_name_plural = 'regole PR degli eventi'

    def __str__(self):
        return f'Regole PR · {self.event}'


class PrPayout(models.Model):
    """A payment to a PR: asked by the PR (requested), then made by us (paid)."""
    STATUS_REQUESTED = 'requested'
    STATUS_PAID = 'paid'
    STATUS_CHOICES = [
        (STATUS_REQUESTED, 'Richiesto'),
        (STATUS_PAID, 'Pagato'),
    ]
    profile = models.ForeignKey(PrProfile, on_delete=models.PROTECT, related_name='payouts')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_REQUESTED, db_index=True)
    requested_at = models.DateTimeField(null=True, blank=True)
    amount_cents = models.PositiveIntegerField(default=0)
    paid_at = models.DateTimeField(null=True, blank=True)
    paid_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    # Bank transfer reference (CRO/TRN) or a note on how it was paid
    reference = models.CharField(max_length=100, blank=True, default='')
    note = models.CharField(max_length=500, blank=True, default='')

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'Pagamento PR {self.profile_id} · {self.amount_cents / 100:.2f} · {self.status}'


class PrCommission(models.Model):
    """One row per ticket sold through a PR (also when it earns nothing: it still counts)."""
    STATUS_ACCRUED = 'accrued'
    STATUS_PAID = 'paid'
    STATUS_REVERSED = 'reversed'
    STATUS_VOID = 'void'
    STATUS_CHOICES = [
        (STATUS_ACCRUED, 'Maturata'),
        (STATUS_PAID, 'Pagata'),
        (STATUS_REVERSED, 'Stornata (biglietto rimborsato o annullato)'),
        (STATUS_VOID, 'Non dovuta'),
    ]
    # Tickets that count as sold by the PR
    COUNTED = (STATUS_ACCRUED, STATUS_PAID)

    ticket = models.OneToOneField('api.Ticket', on_delete=models.PROTECT, related_name='pr_commission')
    order = models.ForeignKey('biglietteria.Order', on_delete=models.PROTECT, related_name='pr_commissions')
    event = models.ForeignKey('api.Event', on_delete=models.PROTECT, related_name='pr_commissions')
    profile = models.ForeignKey(PrProfile, on_delete=models.PROTECT, related_name='commissions')
    # The code used at purchase time (copy: the PR may change code later)
    code = models.CharField(max_length=30)
    amount_cents = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_ACCRUED, db_index=True)
    void_reason = models.CharField(max_length=30, blank=True, default='')
    payout = models.ForeignKey(PrPayout, null=True, blank=True, on_delete=models.PROTECT, related_name='commissions')
    created_at = models.DateTimeField(auto_now_add=True)
    reversed_at = models.DateTimeField(null=True, blank=True)
    # The ticket was refunded after we had already paid the PR: to recover by hand
    reversed_after_payout = models.BooleanField(default=False)

    class Meta:
        ordering = ['id']
        indexes = [models.Index(fields=['profile', 'event', 'status'])]

    def __str__(self):
        return f'Provvigione {self.amount_cents / 100:.2f} · PR {self.profile_id} · {self.status}'


class PrPayoutDetails(models.Model):
    """What we need to pay a PR. Asked only when the PR requests a payment above the threshold.

    Visible to the PR (masked) and to `pr.manage` only.
    TODO legale: fields and form of the "prestazione occasionale con ritenuta d'acconto"
    to be confirmed with the commercialista (annual limits, signed receipt, address).
    """
    profile = models.OneToOneField(PrProfile, on_delete=models.PROTECT, related_name='payout_details')
    full_name = models.CharField(max_length=150)
    fiscal_code = models.CharField(max_length=16)
    address = models.CharField(max_length=300)
    iban = models.CharField(max_length=34)
    occasional_work_accepted_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'dati di pagamento PR'
        verbose_name_plural = 'dati di pagamento PR'

    def __str__(self):
        return f'Dati di pagamento PR {self.profile_id}'


class PrClickDaily(models.Model):
    """Clicks on a PR's link, counted per day. No IP or browser data is kept."""
    profile = models.ForeignKey(PrProfile, on_delete=models.CASCADE, related_name='clicks')
    day = models.DateField()
    count = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['profile', 'day'], name='pr_click_once_per_day')]
