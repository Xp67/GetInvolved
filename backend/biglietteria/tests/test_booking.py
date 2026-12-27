"""Abbonamento Booking ELEFIX (guida §17): fasce "prenota ora, paga all'ingresso"."""
import hashlib
import hmac
import json

from django.test import TestCase, override_settings

from api.models import Ticket, TicketCategory
from biglietteria.models import Order, OutboxEmail, PaymentRecord

from .helpers import ELEFIX_TOKEN, TicketingFixture, base_settings, make_user

BOOKING_ON = dict(BOOKING_SUBSCRIPTION_ACTIVE='1', BOOKING_SUBSCRIPTION_STATUS='active')
BOOKING_OFF = dict(BOOKING_SUBSCRIPTION_ACTIVE='0', BOOKING_SUBSCRIPTION_STATUS='locked',
                   BOOKING_SUBSCRIPTION_SUBSCRIBE_URL='https://elefix.test/client/billing')


@base_settings
@override_settings(**BOOKING_ON)
class DoorBookingTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.vip.payment_mode = TicketCategory.PAYMENT_DOOR
        self.vip.save()

    def test_booking_issues_tickets_without_payment(self):
        res, create = self.checkout(self.vip, 2)
        self.assertEqual(res.status_code, 201, res.data)
        create.assert_not_called()  # nessun PaymentIntent
        self.assertIsNone(res.data['payment'])
        order = self.order_from(res)
        self.assertEqual((order.status, order.payment_provider), (Order.STATUS_BOOKED, Order.PROVIDER_DOOR))
        self.assertIsNone(order.paid_at)
        self.assertEqual(order.tickets.filter(status=Ticket.STATUS_VALID).count(), 2)
        self.assertFalse(PaymentRecord.objects.exists())
        self.assertTrue(OutboxEmail.objects.filter(order=order, kind=OutboxEmail.KIND_ORDER_TICKETS).exists())
        self.assertEqual(res.data['order']['status_label'], "Prenotato: si paga all'ingresso")

    def test_booking_takes_capacity(self):
        res, _ = self.checkout(self.vip, 4)
        self.assertEqual(res.status_code, 201, res.data)
        other = make_user('altro')
        res, _ = self.checkout(self.vip, 1, user=other)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'not_enough_left')

    def test_limit_of_booked_tickets_per_account(self):
        self.vip.total_quantity = 20
        self.vip.save()
        self.event.legal_capacity = 50
        self.event.save()
        self.assertEqual(self.checkout(self.vip, 3)[0].status_code, 201)
        res, _ = self.checkout(self.vip, 2)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.data['code'], 'too_many_bookings')

    def test_mixed_payment_modes_refused(self):
        self.api.force_authenticate(self.buyer)
        res = self.api.post('/api/biglietteria/checkout/', {
            'event': self.event.id, 'idempotency_key': 'mix-1',
            'items': [{'category': self.vip.id, 'quantity': 1, 'holder_names': ['A']},
                      {'category': self.early.id, 'quantity': 1, 'holder_names': ['B']}],
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'mixed_payment_modes')

    def test_offer_and_config_show_the_mode(self):
        res = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/')
        modes = {c['id']: c['payment_mode'] for c in res.json()['categories']}
        self.assertEqual(modes[self.vip.id], 'door')
        self.assertEqual(modes[self.early.id], 'online')
        self.assertTrue(self.client.get('/api/biglietteria/config/').json()['booking_attivo'])

    def test_scanner_shows_amount_due_at_the_door(self):
        order = self.order_from(self.checkout(self.vip, 1)[0])
        ticket = order.tickets.get()
        self.api.force_authenticate(self.organizer)
        res = self.api.post(f'/api/biglietteria/scanner/events/{self.event.id}/checkin/',
                            {'ticket_code': str(ticket.ticket_code)}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data['ticket']['pagamento_ingresso'])
        self.assertEqual(res.data['ticket']['da_pagare_cents'], 5000)
        stats = self.api.get(f'/api/biglietteria/organizer/events/{self.event.id}/stats/').data
        self.assertEqual(stats['door'], {'booked_tickets': 1, 'due_cents': 0, 'collected_cents': 5000})
        # un biglietto pagato online non ha niente da pagare
        paid = self.buy(self.early).tickets.get()
        self.api.force_authenticate(self.organizer)
        res = self.api.get(f'/api/biglietteria/scanner/events/{self.event.id}/tickets/')
        by_code = {t['ticket_code']: t for t in res.data['tickets']}
        self.assertFalse(by_code[str(paid.ticket_code)]['pagamento_ingresso'])
        self.assertEqual(by_code[str(paid.ticket_code)]['da_pagare_cents'], 0)

    def test_buyer_cancels_booking_and_frees_seats(self):
        order = self.order_from(self.checkout(self.vip, 4)[0])
        self.api.force_authenticate(self.buyer)
        res = self.api.post(f'/api/biglietteria/orders/{order.public_id}/cancel/')
        self.assertEqual(res.status_code, 200, res.data)
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_CANCELLED)
        self.assertFalse(order.tickets.filter(status__in=Ticket.ACTIVE_STATUSES).exists())
        self.assertEqual(self.checkout(self.vip, 4, user=make_user('dopo'))[0].status_code, 201)

    def test_email_says_to_pay_at_the_door(self):
        from biglietteria import outbox
        order = self.order_from(self.checkout(self.vip, 1)[0])
        message = outbox.build_order_tickets(OutboxEmail.objects.get(order=order))
        self.assertIn("Da pagare all'ingresso: ", message.text)


@base_settings
@override_settings(**BOOKING_OFF)
class WithoutBookingSubscriptionTests(TicketingFixture, TestCase):
    """Fallback: senza abbonamento solo pagamento online."""

    def test_door_category_sells_online_when_locked(self):
        self.vip.payment_mode = TicketCategory.PAYMENT_DOOR
        self.vip.save()
        res, create = self.checkout(self.vip, 1)
        self.assertEqual(res.status_code, 201, res.data)
        create.assert_called_once()
        self.assertEqual(self.order_from(res).status, Order.STATUS_PENDING)
        offer = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/').json()
        self.assertEqual({c['id']: c['payment_mode'] for c in offer['categories']}[self.vip.id], 'online')

    def test_panel_cannot_turn_on_door_payment(self):
        from api.serializers.ticket_serializers import TicketCategorySerializer
        s = TicketCategorySerializer(self.vip, data={'payment_mode': 'door'}, partial=True)
        self.assertFalse(s.is_valid())
        self.assertIn('payment_mode', s.errors)

    def test_booking_status_for_panel(self):
        staff = make_user('staff')
        from .helpers import grant
        grant(staff, 'tickets.manage')
        self.api.force_authenticate(staff)
        res = self.api.get('/api/biglietteria/organizer/booking/')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['stato'], 'locked')
        self.assertEqual(res.data['subscribe_url'], 'https://elefix.test/client/billing')
        self.api.force_authenticate(make_user('cliente'))
        self.assertEqual(self.api.get('/api/biglietteria/organizer/booking/').status_code, 403)


# l'ultimo decoratore applicato (quello sopra) vince: il token dopo BASE_SETTINGS
@override_settings(ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN, **BOOKING_ON)
@base_settings
class LockEnforceTests(TicketingFixture, TestCase):
    """§17.3: allo scadere del grace ELEFIX forza il ritorno al pagamento online."""
    URL = '/api/v1/payments/internal/booking-lock-enforce/'

    def post(self, body, token=ELEFIX_TOKEN, signature=None):
        raw = json.dumps(body).encode()
        sig = signature or 'sha256=' + hmac.new(token.encode(), raw, hashlib.sha256).hexdigest()
        return self.client.post(self.URL, raw, content_type='application/json',
                                HTTP_X_ELEFIX_AUTH_TOKEN=token, HTTP_X_ELEFIX_SIGNATURE=sig)

    def test_switches_door_categories_and_is_idempotent(self):
        self.vip.payment_mode = TicketCategory.PAYMENT_DOOR
        self.vip.save()
        booked = self.order_from(self.checkout(self.vip, 1)[0])
        body = {'kind': 'booking_grace_expired', 'project_id': 'p', 'subscription_id': 's', 'ts': 1716000000}
        res = self.post(body)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {'ok': True, 'switched': True, 'previous_mode': 'door',
                                      'current_mode': 'online', 'categories': [self.vip.id]})
        self.vip.refresh_from_db()
        self.assertEqual(self.vip.payment_mode, 'online')
        # la prenotazione già fatta resta valida (il lock non sequestra i dati)
        booked.refresh_from_db()
        self.assertEqual(booked.status, Order.STATUS_BOOKED)
        res = self.post(body)
        self.assertEqual(res.json()['switched'], False)
        self.assertEqual(res.json()['previous_mode'], 'online')

    def test_token_and_signature_required(self):
        body = {'kind': 'booking_grace_expired'}
        self.assertEqual(self.post(body, token='sbagliato').status_code, 403)
        self.assertEqual(self.post(body, signature='sha256=' + '0' * 64).status_code, 403)
        with override_settings(ELEFIX_INSTANCE_AUTH_TOKEN=''):
            self.assertEqual(self.post(body).status_code, 403)
