from django.db import models
from django.core.validators import RegexValidator
from django.contrib.auth.models import AbstractUser
from django.utils.translation import gettext_lazy as _
from django.db.models.signals import post_save
from django.dispatch import receiver
import string
import secrets
import uuid
import re

# Create your models here.

def generate_affiliate_code():
    length = 8
    chars = string.ascii_uppercase + string.digits
    return ''.join(secrets.choice(chars) for _ in range(length))

class PermissionCategory(models.Model):
    name = models.CharField(max_length=100, unique=True)

    def __str__(self):
        return self.name

class AppPermission(models.Model):
    name = models.CharField(max_length=100)
    codename = models.CharField(max_length=100, unique=True)
    category = models.ForeignKey(PermissionCategory, on_delete=models.CASCADE, related_name='permissions')

    def __str__(self):
        return f"{self.category.name} - {self.name}"

class Role(models.Model):
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True)
    permissions = models.ManyToManyField(AppPermission, related_name='roles', blank=True)
    is_deletable = models.BooleanField(default=True)

    def __str__(self):
        return self.name

class User(AbstractUser):
    email = models.EmailField(_('email address'), unique=True)
    roles = models.ManyToManyField(Role, related_name='users', blank=True)
    phone_number = models.CharField(max_length=20, blank=True, null=True)
    bio = models.TextField(max_length=500, blank=True, null=True)
    avatar = models.ImageField(upload_to='avatars/', null=True, blank=True)
    affiliate_code = models.CharField(max_length=15, unique=True, blank=True)
    affiliated_to = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='affiliates')
    affiliation_date = models.DateTimeField(null=True, blank=True)
    onboarding_completed = models.BooleanField(default=False)

    USERNAME_FIELD = 'email'
    REQUIRED_FIELDS = ['username']

    def __str__(self):
        return self.email

    def save(self, *args, **kwargs):
        if not self.affiliate_code:
            self.affiliate_code = generate_affiliate_code()
            while User.objects.filter(affiliate_code=self.affiliate_code).exists():
                self.affiliate_code = generate_affiliate_code()

        if self.affiliate_code:
            self.affiliate_code = self.affiliate_code.upper()

        if self.email:
            self.email = self.email.lower()
        super().save(*args, **kwargs)

    @property
    def is_super_admin(self):
        return self.is_superuser or self.roles.filter(name='Super Admin').exists()

    def get_all_permissions(self):
        if self.is_super_admin:
            return list(AppPermission.objects.values_list('codename', flat=True))

        return list(AppPermission.objects.filter(roles__users=self).values_list('codename', flat=True).distinct())

    @property
    def is_staff_member(self):
        """Admin o addetto ai lavori: ha accesso al pannello staff (/gestione/).

        I clienti hanno solo i permessi del ruolo Base (CUSTOMER_PERMISSIONS):
        dopo il login vanno al loro profilo sul sito.
        """
        if self.is_super_admin:
            return True
        from api.permission_registry import CUSTOMER_PERMISSIONS
        return (
            AppPermission.objects.filter(roles__users=self)
            .exclude(codename__in=CUSTOMER_PERMISSIONS)
            .exists()
        )

    def has_app_permission(self, codename):
        if self.is_super_admin:
            return True
        return self.roles.filter(permissions__codename=codename).exists()

@receiver(post_save, sender=User)
def assign_base_role(sender, instance, created, **kwargs):
    if created:
        base_role = Role.objects.filter(name='Base').first()
        if base_role:
            instance.roles.add(base_role)


def generate_wallet_class_id(title):
    """Generate a Google Wallet class ID from event title + 8 random alphanumeric chars."""
    clean = re.sub(r'[^a-zA-Z0-9]', '', title.lower())
    if not clean:
        clean = 'event'
    random_part = ''.join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(8))
    return f"{clean}_{random_part}"


class Event(models.Model):
    STATUS_CHOICES = [
        ('DRAFT', 'Bozza'),
        ('PUBLISHED', 'Pubblicato'),
        ('TO_BE_REFUNDED', 'Da Rimborsare'),
        ('CONCLUDED', 'Concluso'),
        ('ARCHIVED', 'Archiviato'),
    ]

    title = models.CharField(max_length=100)
    description = models.TextField(blank=True, default='')
    location = models.CharField(max_length=200, blank=True, default='')

    # Location metadata (auto-filled from AddressAutocomplete)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    country_code = models.CharField(max_length=2, blank=True, default='')

    # Date & Time (separated)
    date = models.DateField(null=True, blank=True)
    start_time = models.TimeField(null=True, blank=True)
    end_time = models.TimeField(null=True, blank=True)

    # Images
    poster_image = models.ImageField(upload_to='events/posters/', null=True, blank=True)
    hero_image = models.ImageField(upload_to='events/heroes/', null=True, blank=True)
    organizer_logo = models.ImageField(upload_to='events/logos/', null=True, blank=True)

    # Styling (sfondo della pagina evento e della vetrina; il resto del tema è in vetrina.EventTheme)
    background_color = models.CharField(
        max_length=7, default='#FFFFFF',
        validators=[RegexValidator(r'^#[0-9A-Fa-f]{6}$', 'Colore non valido: usa il formato #RRGGBB (per esempio #FF6600).')],
    )

    # Google Wallet
    google_wallet_class_id = models.CharField(max_length=200, unique=True, blank=True)

    # Ticket clauses
    ticket_clauses = models.TextField(blank=True, default='')

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='DRAFT')
    created_at = models.DateTimeField(auto_now_add=True)
    organizer = models.ForeignKey(User, on_delete=models.CASCADE, related_name='organized_events')

    # --- biglietteria ---
    # Legal capacity: sales stop when issued + reserved tickets reach it (0 = no limit)
    legal_capacity = models.PositiveIntegerField(default=0)
    max_tickets_per_order = models.PositiveIntegerField(default=6)
    # --- fine biglietteria ---

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        if not self.google_wallet_class_id:
            self.google_wallet_class_id = generate_wallet_class_id(self.title)
            # Ensure uniqueness
            while Event.objects.filter(google_wallet_class_id=self.google_wallet_class_id).exists():
                self.google_wallet_class_id = generate_wallet_class_id(self.title)
        super().save(*args, **kwargs)

class TicketCategory(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name='ticket_categories')
    name = models.CharField(max_length=100)
    description = models.TextField(blank=True, default='')
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    total_quantity = models.PositiveIntegerField(default=0)

    # Sale dates
    sale_start_date = models.DateField(null=True, blank=True)
    sale_start_time = models.TimeField(null=True, blank=True)
    sale_end_date = models.DateField(null=True, blank=True)
    sale_end_time = models.TimeField(null=True, blank=True)

    # Aesthetics
    logo = models.ImageField(upload_to='tickets/logos/', null=True, blank=True)
    card_bg_type = models.CharField(max_length=20, choices=[('solid', 'Fisso'), ('gradient', 'Gradiente')], default='solid')
    card_bg_color = models.CharField(max_length=7, default='#FFFFFF')
    card_bg_color2 = models.CharField(max_length=7, default='#FFFFFF')

    # --- biglietteria ---
    # Categories sharing a non-empty tier_group are price bands sold one after the
    # other (early bird -> prevendita 1 -> ...): only the first one, by sort_order,
    # that still has stock and is inside its sale window is on sale.
    tier_group = models.CharField(max_length=50, blank=True, default='')
    sort_order = models.PositiveIntegerField(default=0)
    # Abbonamento Booking ELEFIX (biglietteria/booking.py): 'door' = prenota ora, paga
    # all'ingresso. Senza abbonamento attivo vale come 'online' (guida ELEFIX §17).
    PAYMENT_ONLINE = 'online'
    PAYMENT_DOOR = 'door'
    payment_mode = models.CharField(max_length=10, default=PAYMENT_ONLINE, choices=[
        (PAYMENT_ONLINE, 'Pagamento online'), (PAYMENT_DOOR, 'Prenotazione, si paga all\'ingresso')])
    # --- fine biglietteria ---

    class Meta:
        ordering = ['sort_order', 'id']

    def __str__(self):
        return f"{self.name} - {self.event.title}"

    @property
    def sold_count(self):
        # Cancelled and refunded tickets give their seat back
        return self.tickets.filter(status__in=Ticket.ACTIVE_STATUSES).count()

    @property
    def remaining_quantity(self):
        from biglietteria.availability import reserved_for_category
        return max(0, self.total_quantity - self.sold_count - reserved_for_category(self))

class EventProgramItem(models.Model):
    """Una riga del programma della serata (docs/VETRINA.md, "Programma").

    Modello collegato all'evento invece di un JSONField: righe con id stabili,
    ordinamento e validazione dei campi fatti da Django (TimeField, max_length),
    cancellazione a cascata con l'evento e niente schema JSON da validare a mano.
    Il pannello riscrive l'intera lista con PUT /api/event/<id>/program/.
    """
    TEXT_MAX = 500

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name='program_items')
    time = models.TimeField()
    title = models.CharField(max_length=120)
    text = models.TextField(blank=True, default='', max_length=TEXT_MAX)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['order', 'id']

    def __str__(self):
        return f"{self.time:%H:%M} {self.title} - {self.event.title}"

class Ticket(models.Model):
    # --- biglietteria ---
    STATUS_VALID = 'valid'
    STATUS_USED = 'used'
    STATUS_VOID = 'void'
    STATUS_REFUNDED = 'refunded'
    STATUS_CHOICES = [
        (STATUS_VALID, 'Valido'),
        (STATUS_USED, 'Usato'),
        (STATUS_VOID, 'Annullato'),
        (STATUS_REFUNDED, 'Rimborsato'),
    ]
    # Tickets that hold a seat
    ACTIVE_STATUSES = (STATUS_VALID, STATUS_USED)
    # --- fine biglietteria ---

    category = models.ForeignKey(TicketCategory, on_delete=models.CASCADE, related_name='tickets')
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name='tickets')
    ticket_code = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    is_checked_in = models.BooleanField(default=False)
    checked_in_at = models.DateTimeField(null=True, blank=True)
    purchase_date = models.DateTimeField(auto_now_add=True)

    # --- biglietteria ---
    holder_name = models.CharField(max_length=120, blank=True, default='')
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_VALID, db_index=True)
    order = models.ForeignKey('biglietteria.Order', null=True, blank=True, on_delete=models.PROTECT, related_name='tickets')
    unit_price_cents = models.PositiveIntegerField(default=0)
    checked_in_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    updated_at = models.DateTimeField(auto_now=True)
    # --- fine biglietteria ---

    @property
    def display_holder_name(self):
        if self.holder_name:
            return self.holder_name
        return f"{self.owner.first_name} {self.owner.last_name}".strip() or self.owner.username

    def __str__(self):
        return f"Ticket {self.ticket_code} - {self.owner.email}"


class AccountToken(models.Model):
    """Link monouso per impostare la password: primo amministratore e reset.

    - ``setup``: magic-link di onboarding emesso da ELEFIX con
      ``manage.py issue_magic_link`` (guida prodotti ELEFIX §10), aperto su
      ``/setup-account?token=``;
    - ``reset``: "Password dimenticata?" del sito, aperto su
      ``/reimposta-password?token=``.

    Il token è opaco (``secrets.token_urlsafe(32)``) e nel database ne resta
    solo lo sha256: chi legge il DB o un backup non può usare i link ancora
    validi. Vale una volta sola (``consumed_at``) e fino a ``expires_at``.
    La logica sta in ``api/account_tokens.py``.
    """
    PURPOSE_SETUP = 'setup'
    PURPOSE_RESET = 'reset'
    PURPOSE_CHOICES = [
        (PURPOSE_SETUP, 'Primo accesso (magic-link ELEFIX)'),
        (PURPOSE_RESET, 'Reimpostazione password'),
    ]

    purpose = models.CharField(max_length=10, choices=PURPOSE_CHOICES)
    email = models.EmailField()
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.CASCADE, related_name='account_tokens')
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=['purpose', 'email'])]

    def __str__(self):
        return f'{self.purpose} · {self.email}'

    @property
    def is_valid(self):
        from django.utils import timezone
        return self.consumed_at is None and self.expires_at > timezone.now()
