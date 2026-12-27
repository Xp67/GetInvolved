"""Real concurrency: several threads with their own DB connection.

Runs on PostgreSQL (select_for_update), or on SQLite when started with
BIGLIETTERIA_CONCURRENCY_TESTS=1 (file database + BEGIN IMMEDIATE, see settings.py).
The default in-memory SQLite test database can't take concurrent writers, so the tests
are skipped there.
"""
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal

from django.db import connection
from django.test import TransactionTestCase

from api.models import Event, Ticket, TicketCategory
from biglietteria import checkin, services
from biglietteria.models import Order

from .helpers import ELEFIX_TOKEN, base_settings, make_user

THREADS = 8


def _supports_concurrency():
    if connection.vendor == 'postgresql':
        return True
    name = str(connection.settings_dict.get('TEST', {}).get('NAME') or '')
    return connection.vendor == 'sqlite' and bool(name) and 'memory' not in name


def _run_parallel(func, n):
    barrier = threading.Barrier(n)

    def worker(i):
        barrier.wait()
        try:
            return func(i)
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(worker, range(n)))


@unittest.skipUnless(_supports_concurrency(), 'needs PostgreSQL or BIGLIETTERIA_CONCURRENCY_TESTS=1')
@base_settings
class ConcurrencyTests(TransactionTestCase):

    def setUp(self):
        self.organizer = make_user('org')
        self.event = Event.objects.create(title='Halloween', organizer=self.organizer, status='PUBLISHED',
                                          date=date(2027, 10, 30), legal_capacity=3, max_tickets_per_order=4)
        self.band = TicketCategory.objects.create(event=self.event, name='Early bird', price=Decimal('10'),
                                                  total_quantity=2, tier_group='ingresso', sort_order=1)
        self.next_band = TicketCategory.objects.create(event=self.event, name='Prevendita', price=Decimal('15'),
                                                       total_quantity=50, tier_group='ingresso', sort_order=2)
        self.buyers = [make_user('c') for _ in range(THREADS)]

    def test_last_seats_go_to_exactly_the_available_buyers(self):
        def buy(i):
            try:
                services.create_order(self.buyers[i], self.event.id,
                                      [services.ItemRequest(self.band.id, 1, [f'Ospite {i}'])], str(uuid.uuid4()))
                return 'ok'
            except services.CheckoutError as exc:
                return exc.code

        results = _run_parallel(buy, THREADS)
        self.assertEqual(results.count('ok'), 2, results)
        self.assertEqual(Order.objects.filter(lines__category=self.band).count(), 2)
        self.assertTrue(set(results) - {'ok'} <= {'tier_changed', 'not_enough_left', 'sold_out'})

    def test_legal_capacity_never_exceeded(self):
        def buy(i):
            category = self.band if i % 2 else self.next_band
            try:
                services.create_order(self.buyers[i], self.event.id,
                                      [services.ItemRequest(category.id, 1, ['X'])], str(uuid.uuid4()))
                return 'ok'
            except services.CheckoutError as exc:
                return exc.code

        results = _run_parallel(buy, THREADS)
        reserved = sum(o.quantity for o in Order.objects.filter(status=Order.STATUS_PENDING))
        self.assertLessEqual(reserved, 3, results)

    def test_webhook_delivered_in_parallel_issues_once(self):
        order, _ = services.create_order(self.buyers[0], self.event.id,
                                         [services.ItemRequest(self.band.id, 2, ['A', 'B'])], 'k')

        def confirm(i):
            return services.confirm_payment(order.pk, 'pi_same', 2000, Order.PROVIDER_STRIPE)[1]

        results = _run_parallel(confirm, THREADS)
        self.assertEqual(results.count('issued'), 1, results)
        self.assertEqual(Ticket.objects.filter(order=order).count(), 2)

    def test_same_qr_on_many_phones_enters_once(self):
        order, _ = services.create_order(self.buyers[0], self.event.id,
                                         [services.ItemRequest(self.band.id, 1, ['A'])], 'k2')
        services.confirm_payment(order.pk, 'pi_1', 1000, Order.PROVIDER_STRIPE)
        code = str(Ticket.objects.get(order=order).ticket_code)

        results = _run_parallel(lambda i: checkin.check_in(self.event.id, code, self.organizer)['result'], THREADS)
        self.assertEqual(results.count('ok'), 1, results)
        self.assertEqual(results.count('already_used'), THREADS - 1)

    def test_same_payment_update_delivered_in_parallel_issues_once(self):
        import hashlib
        import hmac
        import json

        from django.test import Client, override_settings

        from biglietteria.models import GatewayEvent, PaymentRecord

        order, _ = services.create_order(self.buyers[0], self.event.id,
                                         [services.ItemRequest(self.band.id, 2, ['A', 'B'])], str(uuid.uuid4()))
        Order.objects.filter(pk=order.pk).update(stripe_payment_intent_id='pi_parallelo',
                                                 payment_provider=Order.PROVIDER_ELEFIX)
        raw = json.dumps({'kind': 'payment_succeeded', 'payment_intent_id': 'pi_parallelo', 'status': 'succeeded',
                          'amount_cents': order.total_cents}, separators=(',', ':'), sort_keys=True).encode()
        sig = 'sha256=' + hmac.new(ELEFIX_TOKEN.encode(), raw, hashlib.sha256).hexdigest()

        def deliver(i):
            with override_settings(ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN, ELEFIX_INSTANCE_SLUG=''):
                r = Client().post('/api/v1/payments/internal/payment-update/', raw, content_type='application/json',
                                  HTTP_X_ELEFIX_AUTH_TOKEN=ELEFIX_TOKEN, HTTP_X_ELEFIX_SIGNATURE=sig)
            return r.status_code

        codes = _run_parallel(deliver, 4)
        self.assertEqual(codes, [200] * 4, codes)
        order.refresh_from_db()
        self.assertEqual((order.status, order.tickets.count()), (Order.STATUS_PAID, 2))
        self.assertEqual(PaymentRecord.objects.filter(order=order).count(), 1)
        self.assertEqual(GatewayEvent.objects.count(), 1)

    def test_pr_discount_cap_holds_with_parallel_checkouts(self):
        from pr import services as pr_services
        from pr.models import PrEventRule

        # A category outside the band group, room for everyone
        free = TicketCategory.objects.create(event=self.event, name='Privé', price=Decimal('20'), total_quantity=50)
        self.event.legal_capacity = 0
        self.event.save()
        promoter = make_user('promoter')
        pr_services.join(promoter, accept_terms=True, nickname='Lupetta')
        pr_services.change_code(promoter, 'LUPA10')
        PrEventRule.objects.create(event=self.event, enabled=True, discount_type=PrEventRule.DISCOUNT_PERCENT,
                                   discount_value=Decimal('10'), commission_cents=100, max_discounted_orders_per_pr=1)

        def buy(i):
            order, _ = services.create_order(self.buyers[i], self.event.id,
                                             [services.ItemRequest(free.id, 1, [f'Ospite {i}'])],
                                             str(uuid.uuid4()), codice_pr='LUPA10')
            return order.discount_cents

        discounts = _run_parallel(buy, THREADS)
        self.assertEqual(sum(1 for d in discounts if d > 0), 1, discounts)
        self.assertEqual(Order.objects.filter(discount_cents__gt=0).count(), 1)
