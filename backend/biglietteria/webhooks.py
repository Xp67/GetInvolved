"""Payment confirmations. Tickets are issued only here, never on the browser's return.

- `stripe_webhook`: our own Stripe account (local development and tests), signature
  checked with STRIPE_WEBHOOK_SECRET. Events: payment_intent.succeeded / payment_failed /
  canceled, charge.refunded.
- `elefix_payment_update`: ELEFIX Stripe Connect broker (production), fixed path
  `/api/v1/payments/internal/payment-update/`, checked with X-Elefix-Auth-Token and the
  HMAC in X-Elefix-Signature (PRODUCT_INTEGRATION_GUIDE §8.4, §8.7).
"""
import hashlib
import hmac
import json
import logging
import uuid

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from . import refunds, services
from .models import GatewayEvent, Order

logger = logging.getLogger(__name__)

MAX_BODY_BYTES = 64 * 1024
# Stripe events carry the whole object (charges, refunds): more room
STRIPE_MAX_BODY_BYTES = 512 * 1024


class BodyTooLarge(Exception):
    pass


def _read_body(request, limit=MAX_BODY_BYTES):
    """At most `limit` bytes: reads limit+1 bytes from the stream and refuses anything longer.

    Content-Length can be missing or wrong (chunked encoding, ASGI): only the bytes actually
    read count. Never more than limit+1 bytes in memory.
    """
    try:
        declared = int(request.headers.get('Content-Length') or 0)
    except ValueError:
        declared = 0
    if declared > limit:
        raise BodyTooLarge
    raw = request.read(limit + 1)
    if len(raw) > limit:
        raise BodyTooLarge
    return raw


def _seen(provider, event_id, event_type):
    """Record a delivery; True if it was already processed.

    Must run inside the transaction that processes the delivery (`_process_once`): if
    processing fails, or the process dies, the mark is rolled back with everything else
    and the gateway's retry processes it again. Two deliveries at once: the second insert
    waits on the unique index until the first commits, then sees it.
    """
    try:
        with transaction.atomic():  # savepoint: the IntegrityError must not break the outer transaction
            GatewayEvent.objects.create(provider=provider, event_id=event_id, event_type=event_type[:100])
        return False
    except IntegrityError:
        return True


def _process_once(provider, event_id, event_type, handler):
    """Mark the delivery as seen and process it in one transaction. Returns True if new."""
    with transaction.atomic():
        if _seen(provider, event_id, event_type):
            return False
        handler()
        return True


def _order_from_intent(intent):
    if intent.get('id'):
        order = Order.objects.filter(stripe_payment_intent_id=intent['id']).first()
        if order:
            return order
    ref = (intent.get('metadata') or {}).get('order_id')
    if ref and _is_uuid(ref):
        return Order.objects.filter(public_id=ref).first()
    return None


def _is_uuid(value):
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


@csrf_exempt
@require_POST
def stripe_webhook(request):
    import stripe
    try:
        payload = _read_body(request, STRIPE_MAX_BODY_BYTES).decode('utf-8')
    except BodyTooLarge:
        return HttpResponse(status=413)
    except UnicodeDecodeError:
        return HttpResponse(status=400)
    if not settings.STRIPE_WEBHOOK_SECRET:
        logger.error('Stripe webhook called but STRIPE_WEBHOOK_SECRET is empty')
        return HttpResponse(status=400)
    try:
        stripe.WebhookSignature.verify_header(payload, request.headers.get('Stripe-Signature', ''),
                                              settings.STRIPE_WEBHOOK_SECRET)
    except (stripe.SignatureVerificationError, ValueError):
        return HttpResponse(status=400)

    event = json.loads(payload)
    event_id, event_type = event.get('id') or '', event.get('type') or ''
    obj = (event.get('data') or {}).get('object') or {}
    try:
        if event_id:
            _process_once(Order.PROVIDER_STRIPE, event_id, event_type, lambda: _handle_stripe_event(event_type, obj))
        else:
            with transaction.atomic():
                _handle_stripe_event(event_type, obj)
    except Exception:
        # Rolled back, "seen" mark included: Stripe retries and we process it then
        logger.exception('Stripe event %s (%s) failed', event_id, event_type)
        return HttpResponse(status=500)
    return HttpResponse(status=200)


def _handle_stripe_event(event_type, obj):
    if event_type == 'payment_intent.succeeded':
        order = _order_from_intent(obj)
        if order is None:
            logger.warning('PaymentIntent %s without a known order', obj.get('id'))
            return
        services.confirm_payment(order.pk, obj['id'], int(obj.get('amount_received') or obj.get('amount') or 0),
                                 Order.PROVIDER_STRIPE)
    elif event_type == 'payment_intent.payment_failed':
        order = _order_from_intent(obj)
        if order:
            # The customer can try another card on the same intent until the reservation ends
            error = (obj.get('last_payment_error') or {}).get('message') or 'Pagamento rifiutato'
            services.note_payment_error(order.pk, error)
    elif event_type == 'payment_intent.canceled':
        order = _order_from_intent(obj)
        if order:
            services.mark_failed(order.pk, 'Pagamento annullato')
    elif event_type == 'charge.refunded':
        if obj.get('payment_intent'):
            refunds.apply_gateway_refund(obj['payment_intent'], int(obj.get('amount_refunded') or 0))


@csrf_exempt
@require_POST
def elefix_payment_update(request):
    try:
        body = _read_body(request)
    except BodyTooLarge:
        return HttpResponse(status=413)
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not token or not hmac.compare_digest(request.headers.get('X-Elefix-Auth-Token', ''), token):
        return HttpResponse(status=403)
    expected = 'sha256=' + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(request.headers.get('X-Elefix-Signature', ''), expected):
        return HttpResponse(status=403)
    try:
        data = json.loads(body)
    except ValueError:
        return HttpResponse(status=400)

    slug = data.get('instance_slug')
    if settings.ELEFIX_INSTANCE_SLUG and slug and slug != settings.ELEFIX_INSTANCE_SLUG:
        return HttpResponse(status=403)

    intent_id = data.get('payment_intent_id') or ''
    order = Order.objects.filter(stripe_payment_intent_id=intent_id).first() if intent_id else None
    if order is None and data.get('external_booking_id'):
        order = Order.objects.filter(pk=data['external_booking_id'], payment_provider=Order.PROVIDER_ELEFIX).first()
    if order is None:
        # Not ours (another product on the same instance?) or unknown: ack, nothing to do
        logger.warning('payment-update for unknown intent %s', intent_id)
        return JsonResponse({'ok': True, 'ignored': True})

    kind, status = data.get('kind', ''), data.get('status', '')
    # Idempotent on (payment_intent_id, kind); refunds also by amount, they can come in steps
    delivery_id = f"{intent_id}:{kind}:{status}:{data.get('refunded_amount_cents', 0)}"

    def handle():
        if kind == 'payment_succeeded' or (kind == 'payment-update' and status == 'succeeded'):
            services.confirm_payment(order.pk, intent_id, int(data.get('amount_cents') or 0), Order.PROVIDER_ELEFIX)
        elif kind == 'payment_failed' or (kind == 'payment-update' and status == 'failed'):
            # The customer can try another card on the same intent until the reservation ends
            services.note_payment_error(order.pk, data.get('failure_reason') or 'Pagamento rifiutato')
        elif kind == 'payment_canceled' or (kind == 'payment-update' and status == 'canceled'):
            services.mark_failed(order.pk, 'Pagamento annullato')
        elif kind == 'charge_refunded' or status in ('refunded', 'partially_refunded'):
            refunds.apply_gateway_refund(intent_id, int(data.get('refunded_amount_cents') or data.get('amount_cents') or 0))

    try:
        new = _process_once(Order.PROVIDER_ELEFIX, delivery_id, kind, handle)
    except Exception:
        # Rolled back, "seen" mark included: ELEFIX retries and we process it then
        logger.exception('payment-update %s failed', delivery_id)
        return HttpResponse(status=500)
    return JsonResponse({'ok': True} if new else {'ok': True, 'duplicate': True})
