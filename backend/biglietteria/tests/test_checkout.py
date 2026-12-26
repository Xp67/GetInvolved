from types import SimpleNamespace
from unittest import mock

from django.test import TestCase

from api.models import Ticket
from biglietteria import availability, pr
from biglietteria.models import GatewayEvent, Order, OutboxEmail, PaymentRecord
from biglietteria.services import expire_stale_orders

from .helpers import TicketingFixture, base_settings, expire, make_user


@base_settings
class CheckoutTests(TicketingFixture, TestCase):

    def test_checkout_creates_pending_order_and_payment_intent(self):
        res, create = self.checkout(self.early, 2, names=['Anna Bianchi', 'Bea Verdi'])
        self.assertEqual(res.status_code, 201, res.data)
        payment = res.data['payment']
        self.assertEqual((payment['provider'], payment['flow'], payment['connected_account_id']), ('stripe', 'elements', ''))
        self.assertTrue(payment['client_secret'].endswith('_secret'))
        kwargs = create.call_args.kwargs
        self.assertEqual((kwargs['amount'], kwargs['currency']), (3000, 'eur'))
        self.assertEqual(kwargs['metadata']['order_id'], res.data['order']['id'])
        order = self.order_from(res)
        self.assertEqual(order.stripe_payment_intent_id, payment['payment_intent_id'])
        self.assertEqual(order.status, Order.STATUS_PENDING)
        self.assertEqual(order.total_cents, 3000)
        self.assertEqual(order.lines.get().holder_names, ['Anna Bianchi', 'Bea Verdi'])
        # No ticket before the payment is confirmed
        self.assertEqual(Ticket.objects.count(), 0)

    def test_login_required(self):
        res = self.api.post('/api/biglietteria/checkout/', {}, format='json')
        self.assertEqual(res.status_code, 401)

    def test_same_idempotency_key_returns_same_order(self):
        res1, _ = self.checkout(self.early, 1, key='chiave-1')
        intent = SimpleNamespace(id=res1.data['payment']['payment_intent_id'],
                                 client_secret=res1.data['payment']['client_secret'], amount=1500)
        with mock.patch('stripe.PaymentIntent.retrieve', return_value=intent):
            res2, create2 = self.checkout(self.early, 1, key='chiave-1')
        self.assertEqual(res1.status_code, 201)
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res1.data['order']['id'], res2.data['order']['id'])
        self.assertEqual(Order.objects.count(), 1)
        create2.assert_not_called()
        self.assertEqual(res2.data['payment']['client_secret'], res1.data['payment']['client_secret'])

    def test_same_key_with_different_items_is_refused(self):
        res1, _ = self.checkout(self.early, 1, key='chiave-x', names=['Anna Bianchi'])
        self.assertEqual(res1.status_code, 201)
        for kwargs in ({'qty': 2, 'names': ['Anna Bianchi', 'Bea Verdi']},   # more tickets
                       {'qty': 1, 'names': ['Carla Neri']},                  # other holder
                       {'qty': 1, 'names': ['Anna Bianchi'], 'codice_pr': 'X1'}):  # PR code added
            qty = kwargs.pop('qty')
            res, create = self.checkout(self.early, qty, key='chiave-x', **kwargs)
            self.assertEqual(res.status_code, 409, res.data)
            self.assertEqual(res.data['code'], 'idempotency_mismatch')
            self.assertEqual(res.data['order_id'], res1.data['order']['id'])
            create.assert_not_called()
        res, create = self.checkout(self.vip, 1, key='chiave-x', names=['Anna Bianchi'])
        self.assertEqual(res.data['code'], 'idempotency_mismatch')
        self.assertEqual(Order.objects.count(), 1)
        # A new key is a new order
        self.assertEqual(self.checkout(self.early, 1, key='chiave-y', names=['Carla Neri'])[0].status_code, 201)

    def test_holder_name_required_for_every_ticket(self):
        res, _ = self.checkout(self.early, 2, names=['Anna'])
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'holder_names_required')
        res, _ = self.checkout(self.early, 1, names=['  '])
        self.assertEqual(res.data['code'], 'holder_names_required')

    def test_max_tickets_per_order(self):
        res, _ = self.checkout(self.pre2, 5)
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'max_per_order')

    def test_unpublished_event_not_on_sale(self):
        self.event.status = 'DRAFT'
        self.event.save()
        res, _ = self.checkout(self.early, 1)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'sales_closed')

    def test_tier_rolls_over_when_reserved_or_sold(self):
        res, _ = self.checkout(self.early, 2)
        self.assertEqual(res.status_code, 201)
        # Early bird fully held by the pending order: the next band is on sale
        group = [self.early, self.pre1, self.pre2]
        self.assertEqual(availability.current_tier(group), self.pre1)
        res, _ = self.checkout(self.early, 1)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'tier_changed')
        self.assertEqual(res.data['current_category']['id'], self.pre1.id)
        self.assertEqual(res.data['current_category']['price_cents'], 2000)
        res, _ = self.checkout(self.pre1, 1)
        self.assertEqual(res.status_code, 201)

    def test_later_band_cannot_be_bought_before_earlier(self):
        res, _ = self.checkout(self.pre1, 1)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'tier_changed')
        self.assertEqual(res.data['current_category']['id'], self.early.id)

    def test_no_split_across_bands(self):
        res, _ = self.checkout(self.early, 3)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'not_enough_left')
        self.assertEqual(res.data['available'], 2)

    def test_expired_reservation_frees_the_band(self):
        res, _ = self.checkout(self.early, 2)
        order = self.order_from(res)
        expire(order)
        self.assertEqual(availability.current_tier([self.early, self.pre1]), self.early)
        res, _ = self.checkout(self.early, 2)
        self.assertEqual(res.status_code, 201)

    def test_legal_capacity_stops_sales(self):
        self.event.legal_capacity = 3
        self.event.save()
        self.assertEqual(self.checkout(self.vip, 2)[0].status_code, 201)
        res, _ = self.checkout(self.vip, 2)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'capacity_reached')
        self.assertEqual(res.data['available'], 1)
        self.assertEqual(self.checkout(self.vip, 1)[0].status_code, 201)
        res, _ = self.checkout(self.early, 1)
        self.assertEqual(res.status_code, 409)
        offer = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/').json()
        self.assertTrue(offer['sold_out'])

    def test_offer_shows_current_band(self):
        data = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/').json()
        by_id = {c['id']: c for c in data['categories']}
        self.assertTrue(by_id[self.early.id]['on_sale'])
        self.assertEqual(by_id[self.pre1.id]['state'], 'waiting')
        self.assertTrue(by_id[self.vip.id]['on_sale'])
        self.assertEqual(by_id[self.early.id]['price_cents'], 1500)

    def test_offer_gives_opening_date_of_bands_not_started(self):
        from datetime import date, time
        self.vip.sale_start_date, self.vip.sale_start_time = date(2099, 9, 1), time(10, 0)
        self.vip.save()
        data = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/').json()
        by_id = {c['id']: c for c in data['categories']}
        self.assertEqual(by_id[self.vip.id]['state'], 'not_started')
        # Local time of BIGLIETTERIA_EVENT_TIMEZONE (Europe/Rome, CEST in September)
        self.assertEqual(by_id[self.vip.id]['sale_start'], '2099-09-01T10:00:00+02:00')
        self.assertIsNone(by_id[self.early.id]['sale_start'])

    def test_sale_window_end_moves_to_next_band(self):
        from datetime import date
        self.early.sale_end_date = date(2020, 1, 1)
        self.early.save()
        self.assertEqual(availability.current_tier([self.early, self.pre1, self.pre2]), self.pre1)

    def test_gateway_down_releases_reservation(self):
        import stripe
        self.api.force_authenticate(self.buyer)
        with mock.patch('stripe.PaymentIntent.create', side_effect=stripe.APIConnectionError('giù')):
            res = self.api.post('/api/biglietteria/checkout/', {
                'event': self.event.id, 'items': [{'category': self.early.id, 'quantity': 2, 'holder_names': ['A', 'B']}],
                'idempotency_key': 'k-down'}, format='json')
        self.assertEqual(res.status_code, 502)
        self.assertEqual(Order.objects.get().status, Order.STATUS_FAILED)
        self.assertEqual(availability.category_remaining(self.early), 2)

    def test_buyer_can_cancel_pending_order(self):
        res, _ = self.checkout(self.early, 2)
        order = self.order_from(res)
        self.api.force_authenticate(self.buyer)
        with mock.patch('stripe.PaymentIntent.cancel') as exp:
            r = self.api.post(f'/api/biglietteria/orders/{order.public_id}/cancel/')
        self.assertEqual(r.status_code, 200)
        exp.assert_called_once()
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_CANCELLED)
        self.assertEqual(availability.category_remaining(self.early), 2)

    def test_order_carries_server_clock_for_the_countdown(self):
        res, _ = self.checkout(self.early, 1)
        self.assertEqual(res.status_code, 201)
        body = res.data['order']
        # Reserved for BIGLIETTERIA_RESERVATION_MINUTES (30) from now
        self.assertTrue(29 * 60 <= body['expires_in_seconds'] <= 30 * 60, body['expires_in_seconds'])
        self.assertTrue(body['server_time'])
        order = self.order_from(res)
        self.api.force_authenticate(self.buyer)
        detail = self.api.get(f'/api/biglietteria/orders/{order.public_id}/').data
        listing = self.api.get('/api/biglietteria/orders/').data
        self.assertIsNotNone(detail['expires_in_seconds'])
        self.assertEqual(listing[0]['expires_in_seconds'] is not None, True)
        self.assertIn('server_time', listing[0])
        # Past the deadline: 0, never negative; not pending: null
        expire(order)
        self.assertEqual(self.api.get(f'/api/biglietteria/orders/{order.public_id}/').data['expires_in_seconds'], 0)
        order.status = Order.STATUS_CANCELLED
        order.save()
        self.assertIsNone(self.api.get(f'/api/biglietteria/orders/{order.public_id}/').data['expires_in_seconds'])

    def test_other_users_cannot_see_order(self):
        res, _ = self.checkout(self.early, 1)
        self.api.force_authenticate(make_user('altro'))
        r = self.api.get(f"/api/biglietteria/orders/{res.data['order']['id']}/")
        self.assertEqual(r.status_code, 404)

    def test_codice_pr_hook_rejects_by_default(self):
        res, _ = self.checkout(self.early, 1, codice_pr='GIULIA10')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'codice_pr_invalid')

    def test_codice_pr_discount_from_resolver(self):
        def resolver(codice, evento, subtotal_cents=0, buyer=None):
            return pr.PrResolution(valid=True, reference='user:7', discount_cents=500)
        with mock.patch('biglietteria.pr.resolve_codice_pr', resolver):
            res, create = self.checkout(self.early, 2, codice_pr='GIULIA10')
        self.assertEqual(res.status_code, 201, res.data)
        order = self.order_from(res)
        self.assertEqual((order.subtotal_cents, order.discount_cents, order.total_cents), (3000, 500, 2500))
        self.assertEqual(order.pr_reference, 'user:7')
        self.assertEqual(create.call_args.kwargs['amount'], 2500)
        self.pay(order)
        prices = sorted(order.tickets.values_list('unit_price_cents', flat=True))
        self.assertEqual(prices, [1250, 1250])

    def test_free_category_issued_without_payment(self):
        from decimal import Decimal
        self.vip.price = Decimal('0')
        self.vip.save()
        res, create = self.checkout(self.vip, 1)
        self.assertEqual(res.status_code, 201)
        create.assert_not_called()
        order = self.order_from(res)
        self.assertEqual(order.status, Order.STATUS_PAID)
        self.assertEqual(order.tickets.count(), 1)
        self.assertIsNone(res.data['payment'])

    def test_legacy_purchase_endpoint_refuses_paid_categories(self):
        self.api.force_authenticate(self.buyer)
        r = self.api.post('/api/tickets/purchase/', {'category': self.early.id}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data['code'], 'payment_required')
        self.assertEqual(Ticket.objects.count(), 0)


@base_settings
class WebhookTests(TicketingFixture, TestCase):

    def test_tickets_issued_only_by_webhook_and_once(self):
        res, _ = self.checkout(self.early, 2, names=['Anna Bianchi', 'Bea Verdi'])
        order = self.order_from(res)
        # The browser coming back from Stripe does not issue anything
        self.api.force_authenticate(self.buyer)
        self.api.get(f'/api/biglietteria/orders/{order.public_id}/')
        self.assertEqual(Ticket.objects.count(), 0)

        self.assertEqual(self.pay(order, event_id='evt_1').status_code, 200)
        self.assertEqual(self.pay(order, event_id='evt_1').status_code, 200)  # same delivery retried
        self.assertEqual(self.pay(order, event_id='evt_2').status_code, 200)  # same payment, other event id
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_PAID)
        tickets = list(order.tickets.order_by('id'))
        self.assertEqual([t.holder_name for t in tickets], ['Anna Bianchi', 'Bea Verdi'])
        self.assertTrue(all(t.status == Ticket.STATUS_VALID and t.owner == self.buyer for t in tickets))
        self.assertEqual(PaymentRecord.objects.count(), 1)
        self.assertEqual(OutboxEmail.objects.filter(order=order).count(), 1)
        self.assertEqual(GatewayEvent.objects.count(), 2)

    def test_bad_signature_rejected(self):
        res, _ = self.checkout(self.early, 1)
        order = self.order_from(res)
        r = self.stripe_event('payment_intent.succeeded', {'id': order.stripe_payment_intent_id,
                                                           'amount_received': 1500}, signature='t=1,v1=falsa')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Ticket.objects.count(), 0)

    def test_failed_attempt_keeps_order_open_cancel_fails_it(self):
        res, _ = self.checkout(self.early, 1)
        order = self.order_from(res)
        self.stripe_event('payment_intent.payment_failed', {
            'id': order.stripe_payment_intent_id, 'last_payment_error': {'message': 'Carta rifiutata'}})
        order.refresh_from_db()
        self.assertEqual((order.status, order.last_payment_error), (Order.STATUS_PENDING, 'Carta rifiutata'))
        self.assertEqual(Ticket.objects.count(), 0)
        self.stripe_event('payment_intent.canceled', {'id': order.stripe_payment_intent_id})
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_FAILED)
        self.assertEqual(availability.category_remaining(self.early), 2)

    def test_expiry_job(self):
        res, _ = self.checkout(self.early, 2)
        order = self.order_from(res)
        expire(order)
        with mock.patch('stripe.PaymentIntent.cancel') as exp:
            self.assertEqual(expire_stale_orders(), 1)
        exp.assert_called_once_with(order.stripe_payment_intent_id, api_key='sk_test_finta')
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_EXPIRED)

    def test_late_payment_issues_if_seats_still_free(self):
        res, _ = self.checkout(self.early, 2)
        order = self.order_from(res)
        expire(order)
        expire_stale_orders()
        self.pay(order)
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_PAID)
        self.assertEqual(order.tickets.count(), 2)

    def test_late_payment_without_seats_needs_refund(self):
        res, _ = self.checkout(self.early, 2)
        late = self.order_from(res)
        expire(late)
        # Meanwhile someone else takes the band
        other = self.buy(self.early, 2, user=make_user('rapido'))
        self.assertEqual(other.status, Order.STATUS_PAID)
        self.pay(late)
        late.refresh_from_db()
        self.assertEqual(late.status, Order.STATUS_NEEDS_REFUND)
        self.assertEqual(late.tickets.count(), 0)
        self.assertEqual(late.payments.get().kind, PaymentRecord.KIND_LATE)
        self.assertTrue(OutboxEmail.objects.filter(order=late, kind=OutboxEmail.KIND_ORDER_NO_CAPACITY).exists())
        # Legal capacity is never exceeded
        self.assertEqual(Ticket.objects.filter(category=self.early).count(), 2)

    def test_one_account_cannot_hoard_seats_with_unpaid_orders(self):
        self.assertEqual(self.checkout(self.vip, 1)[0].status_code, 201)
        self.assertEqual(self.checkout(self.vip, 1)[0].status_code, 201)
        res, create = self.checkout(self.vip, 1)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'too_many_pending')
        self.assertEqual(len(res.data['pending_orders']), 2)
        create.assert_not_called()
        # Another buyer is not affected; an expired reservation no longer counts
        self.assertEqual(self.checkout(self.vip, 1, user=make_user('altro'))[0].status_code, 201)
        for order in Order.objects.filter(buyer=self.buyer):
            expire(order)
        self.assertEqual(self.checkout(self.vip, 1, key='stessa')[0].status_code, 201)
        # At the limit, retrying with the key of an open order still gives that order back
        with self.settings(BIGLIETTERIA_MAX_PENDING_ORDERS=1), \
                mock.patch('stripe.PaymentIntent.retrieve', return_value=SimpleNamespace(
                    id=Order.objects.get(idempotency_key='stessa').stripe_payment_intent_id,
                    client_secret='x_secret', amount=5000)):
            self.assertEqual(self.checkout(self.vip, 1, key='stessa')[0].status_code, 200)
            self.assertEqual(self.checkout(self.vip, 1, key='nuova')[0].status_code, 409)

    def test_underpaid_confirmation_issues_no_tickets(self):
        res, _ = self.checkout(self.early, 2)
        order = self.order_from(res)
        self.assertEqual(order.total_cents, 3000)
        self.pay(order, amount=1)
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_NEEDS_REFUND)
        self.assertEqual(order.tickets.count(), 0)
        payment = order.payments.get()
        self.assertEqual((payment.kind, payment.amount_cents), (PaymentRecord.KIND_LATE, 1))
        self.assertTrue(payment.needs_refund)
        # The seats go back on sale
        self.assertEqual(availability.category_remaining(self.early), 2)

    def test_double_payment_is_flagged_not_issued_twice(self):
        order = self.buy(self.early, 1)
        self.pay(order, intent='pi_secondo')
        order.refresh_from_db()
        self.assertEqual(order.tickets.count(), 1)
        dup = order.payments.get(payment_intent_id='pi_secondo')
        self.assertEqual(dup.kind, PaymentRecord.KIND_DUPLICATE)
        self.assertTrue(dup.needs_refund)

    def test_webhook_error_lets_stripe_retry(self):
        res, _ = self.checkout(self.early, 1)
        order = self.order_from(res)
        with mock.patch('biglietteria.services.confirm_payment', side_effect=RuntimeError('db giù')):
            r = self.pay(order, event_id='evt_retry')
        self.assertEqual(r.status_code, 500)
        self.assertFalse(GatewayEvent.objects.filter(event_id='evt_retry').exists())
        self.assertEqual(self.pay(order, event_id='evt_retry').status_code, 200)
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_PAID)

    def test_stripe_crash_halfway_is_rolled_back(self):
        res, _ = self.checkout(self.early, 1)
        order = self.order_from(res)
        with mock.patch('biglietteria.services.wallet.ensure_rows', side_effect=RuntimeError('a metà')):
            self.assertEqual(self.pay(order, event_id='evt_meta').status_code, 500)
        self.assertEqual((Ticket.objects.count(), PaymentRecord.objects.count()), (0, 0))
        self.assertFalse(GatewayEvent.objects.filter(event_id='evt_meta').exists())
        self.assertEqual(self.pay(order, event_id='evt_meta').status_code, 200)
        self.assertEqual(self.pay(order, event_id='evt_meta').status_code, 200)
        self.assertEqual((Ticket.objects.count(), PaymentRecord.objects.count()), (1, 1))

    def test_fiscal_title_to_print_created_on_payment(self):
        order = self.buy(self.early, 2)
        statuses = [t.fiscal_title.status for t in order.tickets.all()]
        self.assertEqual(statuses, ['to_print', 'to_print'])
