import hashlib
import hmac
import itertools
import json
import time
import uuid
from datetime import date, time as dtime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from api.models import AppPermission, Event, PermissionCategory, Role, TicketCategory
from biglietteria.models import Order

User = get_user_model()

WEBHOOK_SECRET = 'whsec_test_segreto'
ELEFIX_TOKEN = 'tok_istanza_test'

_counter = itertools.count(1)

BASE_SETTINGS = dict(
    STRIPE_SECRET_KEY='sk_test_finta',
    STRIPE_WEBHOOK_SECRET=WEBHOOK_SECRET,
    BIGLIETTERIA_PAYMENT_PROVIDER='stripe',
    FRONTEND_URL='https://front.test',
    BACKEND_PUBLIC_URL='https://api.test',
    ELEFIX_BASE_URL='',
    ELEFIX_INSTANCE_AUTH_TOKEN='',
    ELEFIX_INSTANCE_SLUG='',
    GOOGLE_WALLET_ENABLED='0',
    GOOGLE_WALLET_STATUS_URL='',
    GOOGLE_WALLET_PASSES_URL='',
    BIGLIETTERIA_WALLET_ISSUER_NAME='',
    ELEFIX_EMAIL_ENABLED=False,
    ELEFIX_ENVIRONMENT='production',
    TITOLO_FISCALE_MODE='registratore',
    EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend',
    PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'],
    CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache', 'LOCATION': 'bigl-tests'}},
)

base_settings = override_settings(**BASE_SETTINGS)


def make_user(prefix='utente', **extra):
    n = next(_counter)
    return User.objects.create_user(username=f'{prefix}{n}', email=f'{prefix}{n}@example.test', password='x', **extra)


def grant(user, codename):
    category, _ = PermissionCategory.objects.get_or_create(name='Biglietti')
    perm, _ = AppPermission.objects.get_or_create(codename=codename, defaults={'name': codename, 'category': category})
    role = Role.objects.create(name=f'ruolo-{codename}-{next(_counter)}')
    role.permissions.add(perm)
    user.roles.add(role)


class TicketingFixture:
    """Event with three price bands in one group and a separate VIP category."""

    def setUp(self):
        super().setUp()
        self.api = APIClient()
        self.organizer = make_user('org')
        self.buyer = make_user('cliente', first_name='Mario', last_name='Rossi')
        self.event = Event.objects.create(
            title='Halloween 2027', description='Festa', location='Via dei Morti 13, Torino',
            date=date(2027, 10, 30), start_time=dtime(22, 0), end_time=dtime(5, 0),
            organizer=self.organizer, status='PUBLISHED', legal_capacity=10, max_tickets_per_order=4,
        )
        self.early = TicketCategory.objects.create(event=self.event, name='Early bird', price=Decimal('15.00'),
                                                   total_quantity=2, tier_group='ingresso', sort_order=1)
        self.pre1 = TicketCategory.objects.create(event=self.event, name='Prevendita 1', price=Decimal('20.00'),
                                                  total_quantity=3, tier_group='ingresso', sort_order=2)
        self.pre2 = TicketCategory.objects.create(event=self.event, name='Prevendita 2', price=Decimal('25.00'),
                                                  total_quantity=20, tier_group='ingresso', sort_order=3)
        self.vip = TicketCategory.objects.create(event=self.event, name='Privé', price=Decimal('50.00'),
                                                 total_quantity=4, sort_order=10)

    # --- buyer side --------------------------------------------------------

    def checkout(self, category, qty=1, user=None, names=None, key=None, **extra):
        user = user or self.buyer
        self.api.force_authenticate(user)
        n = next(_counter)

        def fake_intent(**kw):
            return SimpleNamespace(id=f'pi_test_{n}', client_secret=f'pi_test_{n}_secret', amount=kw['amount'])

        with mock.patch('stripe.PaymentIntent.create', side_effect=fake_intent) as create:
            res = self.api.post('/api/biglietteria/checkout/', {
                'event': self.event.id,
                'items': [{'category': category.id, 'quantity': qty,
                           'holder_names': names if names is not None else [f'Ospite {i}' for i in range(qty)]}],
                'idempotency_key': key or str(uuid.uuid4()),
                **extra,
            }, format='json')
        self.api.force_authenticate(None)
        return res, create

    def order_from(self, res):
        return Order.objects.get(public_id=res.data['order']['id'])

    # --- Stripe webhook -----------------------------------------------------

    def stripe_signed(self, payload):
        t = int(time.time())
        sig = hmac.new(WEBHOOK_SECRET.encode(), f'{t}.{payload}'.encode(), hashlib.sha256).hexdigest()
        return f't={t},v1={sig}'

    def stripe_event(self, event_type, obj, event_id=None, signature=None):
        payload = json.dumps({'id': event_id or f'evt_{next(_counter)}', 'type': event_type, 'data': {'object': obj}})
        return self.client.post('/api/biglietteria/stripe/webhook/', payload, content_type='application/json',
                                HTTP_STRIPE_SIGNATURE=signature or self.stripe_signed(payload))

    def pay(self, order, intent=None, event_id=None, amount=None):
        return self.stripe_event('payment_intent.succeeded', {
            'id': intent or order.stripe_payment_intent_id,
            'object': 'payment_intent',
            'metadata': {'order_id': str(order.public_id)},
            'status': 'succeeded',
            'amount_received': order.total_cents if amount is None else amount,
        }, event_id=event_id)

    def buy(self, category, qty=1, **kw):
        res, _ = self.checkout(category, qty, **kw)
        assert res.status_code == 201, res.data
        order = self.order_from(res)
        self.pay(order)
        order.refresh_from_db()
        return order

    # --- ELEFIX payment-update ----------------------------------------------

    def elefix_post(self, body, token=ELEFIX_TOKEN, bad_signature=False):
        raw = json.dumps(body, separators=(',', ':'), sort_keys=True).encode()
        sig = hmac.new(token.encode(), raw, hashlib.sha256).hexdigest()
        if bad_signature:
            sig = '0' * 64
        return self.client.post('/api/v1/payments/internal/payment-update/', raw, content_type='application/json',
                                HTTP_X_ELEFIX_AUTH_TOKEN=token, HTTP_X_ELEFIX_SIGNATURE=f'sha256={sig}')


def expire(order, minutes=1):
    Order.objects.filter(pk=order.pk).update(expires_at=timezone.now() - timedelta(minutes=minutes))
    order.refresh_from_db()
