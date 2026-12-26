"""Payment gateways. All provider-specific code is here.

- `ElefixGateway`: production. GetInvolved is an ELEFIX catalogue product; ELEFIX does not
  inject a Stripe secret key, all Stripe calls go through its Stripe Connect broker
  (PRODUCT_INTEGRATION_GUIDE §8). The broker creates a PaymentIntent on the instance's
  connected account; the browser pays with Stripe.js (Payment Element) using
  `publishable_key` + `connected_account_id`; ELEFIX confirms with a signed POST to
  `/api/v1/payments/internal/payment-update/`.
- `StripeCheckoutGateway`: local development with our own STRIPE_SECRET_KEY: a Stripe
  Checkout Session (redirect), confirmed by the `checkout.session.completed` webhook.

In both cases tickets are issued only when the server-side confirmation arrives.
"""
import logging
from dataclasses import dataclass
from datetime import timedelta

import requests
from django.conf import settings
from django.utils import timezone

from .models import Order

logger = logging.getLogger(__name__)

ELEFIX_TIMEOUT = 10


class PaymentError(Exception):
    """The gateway refused or could not be reached. Message is safe to log, not to show."""


@dataclass
class RefundResult:
    refund_id: str
    status: str  # 'succeeded' | 'pending' | 'failed'
    amount_cents: int


def provider_name():
    choice = (settings.BIGLIETTERIA_PAYMENT_PROVIDER or 'auto').lower()
    if choice in (Order.PROVIDER_ELEFIX, Order.PROVIDER_STRIPE):
        return choice
    elefix_ready = bool(settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_AUTH_TOKEN and settings.ELEFIX_INSTANCE_SLUG)
    if elefix_ready and not settings.STRIPE_SECRET_KEY:
        return Order.PROVIDER_ELEFIX
    return Order.PROVIDER_STRIPE


def get_gateway(name=None):
    name = name or provider_name()
    if name == Order.PROVIDER_ELEFIX:
        return ElefixGateway()
    return StripeCheckoutGateway()


def frontend_url(path):
    return f'{settings.FRONTEND_URL}{path}'


class StripeCheckoutGateway:
    name = Order.PROVIDER_STRIPE

    def _stripe(self):
        import stripe
        if not settings.STRIPE_SECRET_KEY:
            raise PaymentError('STRIPE_SECRET_KEY non configurata')
        return stripe

    def start_payment(self, order):
        stripe = self._stripe()
        line_items = [{
            'quantity': line.quantity,
            'price_data': {
                'currency': order.currency,
                'unit_amount': line.unit_price_cents,
                'product_data': {'name': f'{order.event.title} · {line.category.name}'},
            },
        } for line in order.lines.select_related('category')]
        if order.discount_cents:
            # Discounted order (PR code): one line with the amount actually due
            line_items = [{
                'quantity': 1,
                'price_data': {
                    'currency': order.currency,
                    'unit_amount': order.total_cents,
                    'product_data': {'name': f'{order.event.title} · ordine {order.reference} ({order.quantity} biglietti)'},
                },
            }]
        params = dict(
            api_key=settings.STRIPE_SECRET_KEY,
            mode='payment',
            customer_email=order.buyer_email,
            client_reference_id=str(order.public_id),
            metadata={'order_id': str(order.public_id), 'order_reference': order.reference},
            payment_intent_data={'metadata': {'order_id': str(order.public_id)}},
            line_items=line_items,
            success_url=frontend_url(f'/ordini/{order.public_id}?esito=ok'),
            cancel_url=frontend_url(f'/ordini/{order.public_id}?esito=annullato'),
            # Stripe accepts 30 minutes to 24 hours
            expires_at=int((timezone.now() + timedelta(minutes=max(settings.BIGLIETTERIA_CHECKOUT_MINUTES, 30))).timestamp()) + 60,
            idempotency_key=f'checkout:{order.public_id}',
        )
        try:
            session = stripe.checkout.Session.create(**params)
        except stripe.StripeError as exc:
            raise PaymentError(str(exc)) from exc
        order.stripe_checkout_session_id = session.id
        order.checkout_url = session.url
        order.save(update_fields=['stripe_checkout_session_id', 'checkout_url', 'updated_at'])
        return {'provider': self.name, 'flow': 'redirect', 'checkout_url': session.url}

    def resume_payment(self, order):
        return {'provider': self.name, 'flow': 'redirect', 'checkout_url': order.checkout_url}

    def cancel(self, order):
        if not order.stripe_checkout_session_id:
            return
        stripe = self._stripe()
        try:
            stripe.checkout.Session.expire(order.stripe_checkout_session_id, api_key=settings.STRIPE_SECRET_KEY)
        except stripe.StripeError as exc:
            # Already expired or completed: the webhook tells us which
            logger.info('Could not expire session %s: %s', order.stripe_checkout_session_id, exc)

    def refund(self, payment_intent_id, amount_cents, idempotency_key):
        stripe = self._stripe()
        try:
            refund = stripe.Refund.create(
                api_key=settings.STRIPE_SECRET_KEY,
                payment_intent=payment_intent_id,
                amount=amount_cents,
                idempotency_key=idempotency_key,
            )
        except stripe.StripeError as exc:
            raise PaymentError(str(exc)) from exc
        status = refund.status if refund.status in ('succeeded', 'pending', 'failed') else 'pending'
        return RefundResult(refund_id=refund.id, status=status, amount_cents=refund.amount)


class ElefixGateway:
    name = Order.PROVIDER_ELEFIX

    def _url(self, path):
        if not (settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG and settings.ELEFIX_INSTANCE_AUTH_TOKEN):
            raise PaymentError('Credenziali ELEFIX non configurate')
        return f'{settings.ELEFIX_BASE_URL}/api/v1/payments/instances/{settings.ELEFIX_INSTANCE_SLUG}/{path}'

    def _post(self, path, body):
        try:
            resp = requests.post(
                self._url(path), json=body, timeout=ELEFIX_TIMEOUT,
                headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN},
            )
        except requests.RequestException as exc:
            raise PaymentError(f'ELEFIX irraggiungibile: {exc}') from exc
        if resp.status_code >= 400:
            raise PaymentError(f'ELEFIX {resp.status_code}: {resp.text[:300]}')
        return resp.json()

    def start_payment(self, order):
        data = self._post('intents/', {
            'booking_id': order.id,
            'booking_serial': order.reference,
            'amount_cents': order.total_cents,
            'intent_type': 'full',
            'currency': order.currency,
            'customer_email': order.buyer_email,
            'customer_name': order.buyer.get_full_name() or order.buyer.username,
            'metadata': {'order_id': str(order.public_id), 'product': 'getinvolved-biglietteria'},
        })
        order.stripe_payment_intent_id = data['payment_intent_id']
        order.save(update_fields=['stripe_payment_intent_id', 'updated_at'])
        return self._instructions(data)

    def _instructions(self, data):
        return {
            'provider': self.name,
            'flow': 'elements',
            'client_secret': data['client_secret'],
            'payment_intent_id': data['payment_intent_id'],
            'publishable_key': data.get('publishable_key') or settings.STRIPE_PUBLISHABLE_KEY,
            'connected_account_id': data.get('connected_account_id', ''),
            'amount_cents': data.get('amount_cents'),
        }

    def resume_payment(self, order):
        # The broker's idempotency key is per booking: asking again returns the same intent
        return self.start_payment(order)

    def cancel(self, order):
        if not order.stripe_payment_intent_id:
            return
        try:
            self._post(f'intents/{order.stripe_payment_intent_id}/cancel/', {})
        except PaymentError as exc:
            logger.info('Could not cancel intent %s: %s', order.stripe_payment_intent_id, exc)

    def refund(self, payment_intent_id, amount_cents, idempotency_key):
        data = self._post(f'intents/{payment_intent_id}/refund/', {'amount_cents': amount_cents})
        status = data.get('status') or 'pending'
        if status not in ('succeeded', 'pending', 'failed'):
            status = 'pending'
        return RefundResult(refund_id=data.get('refund_id') or '', status=status,
                            amount_cents=data.get('amount_cents') or amount_cents)
