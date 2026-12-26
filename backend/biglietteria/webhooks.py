"""Payment confirmations. Tickets are issued only here, never on the browser's return.

- `stripe_webhook`: our own Stripe account (local development), signature checked with
  STRIPE_WEBHOOK_SECRET.
- `elefix_payment_update`: ELEFIX Stripe Connect broker (production), fixed path
  `/api/v1/payments/internal/payment-update/`, checked with X-Elefix-Auth-Token and the
  HMAC in X-Elefix-Signature (PRODUCT_INTEGRATION_GUIDE §8.4, §8.7).
"""
import hashlib
import hmac
import json
import logging

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from . import refunds, services
from .models import GatewayEvent, Order

logger = logging.getLogger(__name__)


def _seen(provider, event_id, event_type):
    """Record a delivery; True if it was already processed."""
    try:
        with transaction.atomic():
            GatewayEvent.objects.create(provider=provider, event_id=event_id, event_type=event_type[:100])
        return False
    except IntegrityError:
        return True


def _forget(provider, event_id):
    # Processing failed: let the gateway's retry run it again
    GatewayEvent.objects.filter(provider=provider, event_id=event_id).delete()


def _order_from_session(session):
    ref = (session.get('metadata') or {}).get('order_id') or session.get('client_reference_id')
    if ref:
        order = Order.objects.filter(public_id=ref).first() if _is_uuid(ref) else None
        if order:
            return order
    if session.get('id'):
        return Order.objects.filter(stripe_checkout_session_id=session['id']).first()
    return None


def _is_uuid(value):
    import uuid
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


@csrf_exempt
@require_POST
def stripe_webhook(request):
    import stripe
    payload = request.body.decode('utf-8')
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
    if event_id and _seen(Order.PROVIDER_STRIPE, event_id, event_type):
        return HttpResponse(status=200)
    try:
        _handle_stripe_event(event_type, (event.get('data') or {}).get('object') or {})
    except Exception:
        logger.exception('Stripe event %s (%s) failed', event_id, event_type)
        _forget(Order.PROVIDER_STRIPE, event_id)
        return HttpResponse(status=500)
    return HttpResponse(status=200)


def _handle_stripe_event(event_type, obj):
    if event_type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded'):
        order = _order_from_session(obj)
        if order is None:
            logger.warning('Checkout session %s without a known order', obj.get('id'))
            return
        if obj.get('payment_status') != 'paid':
            return  # async methods (bank debit): wait for async_payment_succeeded
        services.confirm_payment(order.pk, obj.get('payment_intent') or f"cs:{obj.get('id')}",
                                 int(obj.get('amount_total') or 0), Order.PROVIDER_STRIPE,
                                 session_id=obj.get('id') or '')
    elif event_type == 'checkout.session.async_payment_failed':
        order = _order_from_session(obj)
        if order:
            services.mark_failed(order.pk, 'Pagamento non riuscito')
    elif event_type == 'checkout.session.expired':
        order = _order_from_session(obj)
        if order and order.stripe_checkout_session_id == obj.get('id'):
            services.mark_expired(order.pk)
    elif event_type == 'charge.refunded':
        if obj.get('payment_intent'):
            refunds.apply_gateway_refund(obj['payment_intent'], int(obj.get('amount_refunded') or 0))


@csrf_exempt
@require_POST
def elefix_payment_update(request):
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not token or not hmac.compare_digest(request.headers.get('X-Elefix-Auth-Token', ''), token):
        return HttpResponse(status=403)
    expected = 'sha256=' + hmac.new(token.encode(), request.body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(request.headers.get('X-Elefix-Signature', ''), expected):
        return HttpResponse(status=403)
    try:
        data = json.loads(request.body)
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
    delivery_id = f"{intent_id}:{kind}:{status}:{data.get('refunded_amount_cents', 0)}"
    if _seen(Order.PROVIDER_ELEFIX, delivery_id, kind):
        return JsonResponse({'ok': True, 'duplicate': True})
    try:
        if kind == 'payment_succeeded' or (kind == 'payment-update' and status == 'succeeded'):
            services.confirm_payment(order.pk, intent_id, int(data.get('amount_cents') or 0), Order.PROVIDER_ELEFIX)
        elif kind == 'payment_failed' or (kind == 'payment-update' and status == 'failed'):
            # The customer can try another card on the same intent until the reservation ends
            services.note_payment_error(order.pk, data.get('failure_reason') or 'Pagamento rifiutato')
        elif kind == 'payment_canceled' or (kind == 'payment-update' and status == 'canceled'):
            services.mark_failed(order.pk, 'Pagamento annullato')
        elif kind == 'charge_refunded' or status in ('refunded', 'partially_refunded'):
            refunds.apply_gateway_refund(intent_id, int(data.get('refunded_amount_cents') or data.get('amount_cents') or 0))
    except Exception:
        logger.exception('payment-update %s failed', delivery_id)
        _forget(Order.PROVIDER_ELEFIX, delivery_id)
        return HttpResponse(status=500)
    return JsonResponse({'ok': True})
