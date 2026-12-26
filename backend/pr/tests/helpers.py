import itertools
import uuid
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.core.cache import cache

from api.models import AppPermission, PermissionCategory, Role
from api.permission_registry import Perms
from biglietteria.tests.helpers import TicketingFixture, base_settings, make_user  # noqa: F401
from pr import services
from pr.models import PrEventRule

_n = itertools.count(1)

VALID_IBAN = 'IT60X0542811101000000123456'
VALID_CF = 'RSSMRA80A01H501U'


def grant_pr_manage(user):
    category, _ = PermissionCategory.objects.get_or_create(name='Programma PR')
    perm, _ = AppPermission.objects.get_or_create(codename=Perms.PR_MANAGE,
                                                  defaults={'name': 'Gestione PR', 'category': category})
    role = Role.objects.create(name=f'ruolo-pr-{next(_n)}')
    role.permissions.add(perm)
    user.roles.add(role)


def stripe_refund(amount, status='succeeded'):
    return SimpleNamespace(id=f're_{uuid.uuid4().hex[:8]}', status=status, amount=amount)


class PrFixture(TicketingFixture):
    """Ticketing fixture + one PR (code GIULIA10) and the programme on for the event."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.pr_user = make_user('promoter')
        self.profile, _ = services.join(self.pr_user, accept_terms=True, nickname=f'Giulietta{next(_n)}')
        services.change_code(self.pr_user, 'giulia10')
        self.profile.refresh_from_db()
        self.rule = PrEventRule.objects.create(
            event=self.event, enabled=True, discount_type=PrEventRule.DISCOUNT_PERCENT,
            discount_value=Decimal('10'), commission_cents=100,
        )

    def make_pr(self, code, nickname=None):
        user = make_user('promoter')
        profile, _ = services.join(user, accept_terms=True, nickname=nickname or f'Pr{next(_n)}x')
        services.change_code(user, code)
        profile.refresh_from_db()
        return user, profile

    def validate(self, code, event=None, user=None):
        self.api.force_authenticate(user)
        res = self.api.get('/api/biglietteria/pr-codes/validate/',
                           {'code': code, 'event': event if event is not None else self.event.id})
        self.api.force_authenticate(None)
        return res

    def buy_with(self, category, qty=1, code='GIULIA10', **kw):
        return self.buy(category, qty, codice_pr=code, **kw)

    def checkout_items(self, items, code='GIULIA10', user=None):
        """Checkout with several lines: items = [(category, qty), ...]."""
        user = user or self.buyer
        self.api.force_authenticate(user)
        n = next(_n)

        def fake_intent(**kw):
            return SimpleNamespace(id=f'pi_pr_{n}', client_secret=f'pi_pr_{n}_secret', amount=kw['amount'])

        with mock.patch('stripe.PaymentIntent.create', side_effect=fake_intent):
            res = self.api.post('/api/biglietteria/checkout/', {
                'event': self.event.id,
                'items': [{'category': c.id, 'quantity': q, 'holder_names': [f'Ospite {i}' for i in range(q)]}
                          for c, q in items],
                'idempotency_key': str(uuid.uuid4()),
                'codice_pr': code,
            }, format='json')
        self.api.force_authenticate(None)
        return res

    def refund(self, order, body=None):
        self.api.force_authenticate(self.organizer)
        with mock.patch('stripe.Refund.create', side_effect=lambda **kw: stripe_refund(kw['amount'])):
            res = self.api.post(f'/api/biglietteria/organizer/orders/{order.public_id}/refund/', body or {},
                                format='json')
        self.api.force_authenticate(None)
        return res

    def event_in_the_past(self):
        self.event.date = date(2020, 1, 1)
        self.event.save(update_fields=['date'])
