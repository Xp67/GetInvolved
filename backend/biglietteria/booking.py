"""Abbonamento Booking di ELEFIX (guida prodotti §17): "prenota ora, paga all'ingresso".

Una fascia di biglietti (``TicketCategory.payment_mode = 'door'``) si può prenotare
senza pagamento online: l'ordine nasce ``booked``, i biglietti col QR vengono emessi
subito (il posto è preso, capienza e fasce valgono come per gli altri) e allo scanner
il biglietto dice "da pagare all'ingresso" con l'importo.

Senza abbonamento la modalità non c'è (fallback del §17: solo pagamento online):

- ``BOOKING_SUBSCRIPTION_ACTIVE=1`` (``STATUS`` active o grace) la sblocca;
- ``locked``: le fasce "all'ingresso" si vendono online (``modalita_effettiva``) e il
  pannello non le lascia accendere;
- allo scadere del grace ELEFIX chiama ``booking-lock-enforce`` (§17.3) e qui le fasce
  tornano ``online`` anche nel database. Le prenotazioni già fatte restano valide.

Abusi: un account non può tenere prenotati più di ``max_tickets_per_order`` biglietti
non pagati per evento.
"""
import hashlib
import hmac
import json
import logging

from django.conf import settings
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from api.models import Ticket, TicketCategory

from .models import Order

logger = logging.getLogger(__name__)

SLUG = 'booking_subscription'
MAX_BODY_BYTES = 16 * 1024


def attivo():
    from piattaforma import addons
    return addons.addon_attivo(SLUG)


def stato():
    """Per pannello e sito: stato dell'abbonamento e CTA (§17.2)."""
    from piattaforma import addons
    s = addons.stato_env(SLUG)
    return {
        'attivo': s in addons.STATI_ATTIVI,
        'stato': s,
        'grace_until': settings.BOOKING_SUBSCRIPTION_GRACE_UNTIL if s == 'grace' else '',
        'subscribe_url': settings.BOOKING_SUBSCRIPTION_SUBSCRIBE_URL,
    }


def modalita_effettiva(category):
    """'door' solo se la fascia lo chiede e l'abbonamento è attivo; altrimenti 'online'."""
    if category.payment_mode == TicketCategory.PAYMENT_DOOR and attivo():
        return TicketCategory.PAYMENT_DOOR
    return TicketCategory.PAYMENT_ONLINE


def booked_tickets_count(buyer, event):
    return Ticket.objects.filter(order__buyer=buyer, order__event=event, order__status=Order.STATUS_BOOKED,
                                 status=Ticket.STATUS_VALID).count()


def cancel_booking(order):
    """Il cliente rinuncia alla prenotazione: i biglietti non ancora entrati si annullano.

    Restituisce (order, cancelled). Nessun rimborso: non è stato pagato niente.
    """
    from .refunds import _cancel_tickets
    from .services import _lock
    with transaction.atomic():
        order = _lock(order.pk)
        if not order.is_door_booking:
            return order, False
        tickets = list(order.tickets.select_for_update().filter(status=Ticket.STATUS_VALID))
        if order.tickets.filter(status=Ticket.STATUS_USED).exists():
            return order, False  # qualcuno è già entrato: lo annulla lo staff, biglietto per biglietto
        if tickets:
            _cancel_tickets(tickets, Ticket.STATUS_VOID)
        order.status = Order.STATUS_CANCELLED
        order.save(update_fields=['status', 'updated_at'])
    return order, True


def enforce_lock():
    """§17.3: le fasce "all'ingresso" tornano a pagamento online. Idempotente."""
    ids = list(TicketCategory.objects.filter(payment_mode=TicketCategory.PAYMENT_DOOR).values_list('id', flat=True))
    if ids:
        TicketCategory.objects.filter(id__in=ids).update(payment_mode=TicketCategory.PAYMENT_ONLINE)
        logger.warning('Abbonamento Booking scaduto: %s fasce passate a pagamento online (%s)', len(ids), ids)
    return ids


@csrf_exempt
@require_POST
def booking_lock_enforce(request):
    """``POST /api/v1/payments/internal/booking-lock-enforce/`` (percorso fisso di ELEFIX).

    Stesso schema di ``payment-update``: ``X-Elefix-Auth-Token`` e ``X-Elefix-Signature``
    (``sha256=`` HMAC del body col token), entrambi con ``hmac.compare_digest``.
    """
    try:
        if int(request.headers.get('Content-Length') or 0) > MAX_BODY_BYTES:
            return HttpResponse(status=413)
    except ValueError:
        return HttpResponse(status=400)
    body = request.read(MAX_BODY_BYTES + 1)
    if len(body) > MAX_BODY_BYTES:
        return HttpResponse(status=413)
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not token or not hmac.compare_digest(request.headers.get('X-Elefix-Auth-Token', ''), token):
        return HttpResponse(status=403)
    expected = 'sha256=' + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(request.headers.get('X-Elefix-Signature', ''), expected):
        return HttpResponse(status=403)
    try:
        data = json.loads(body or b'{}')
    except ValueError:
        return HttpResponse(status=400)
    if not isinstance(data, dict):
        return HttpResponse(status=400)
    if data.get('kind') not in (None, '', 'booking_grace_expired'):
        return JsonResponse({'ok': True, 'ignored': True})
    switched = enforce_lock()
    return JsonResponse({
        'ok': True,
        'switched': bool(switched),
        'previous_mode': TicketCategory.PAYMENT_DOOR if switched else TicketCategory.PAYMENT_ONLINE,
        'current_mode': TicketCategory.PAYMENT_ONLINE,
        'categories': switched,
    })
