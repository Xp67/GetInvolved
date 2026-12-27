import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from api.models import Ticket
from api.permission_registry import Perms
from biglietteria import availability
from biglietteria.models import FiscalTitle, Order, PaymentRecord, Refund, ScanLog, WalletPass

from .helpers import TicketingFixture, base_settings, grant, make_user


def stripe_refund(amount, status='succeeded'):
    return SimpleNamespace(id=f're_{uuid.uuid4().hex[:8]}', status=status, amount=amount)


@base_settings
class RefundTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.order = self.buy(self.early, 2, names=['Anna', 'Bea'])
        self.api.force_authenticate(self.organizer)

    def refund(self, body=None, order=None):
        order = order or self.order
        with mock.patch('stripe.Refund.create', side_effect=lambda **kw: stripe_refund(kw['amount'])) as create:
            res = self.api.post(f'/api/biglietteria/organizer/orders/{order.public_id}/refund/', body or {}, format='json')
        return res, create

    def test_full_refund(self):
        res, create = self.refund()
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(create.call_args.kwargs['amount'], 3000)
        self.assertEqual(create.call_args.kwargs['payment_intent'], self.order.stripe_payment_intent_id)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_REFUNDED)
        self.assertEqual(self.order.refunded_cents, 3000)
        self.assertEqual(set(self.order.tickets.values_list('status', flat=True)), {Ticket.STATUS_REFUNDED})
        # Seats are back on sale, Wallet passes will go INACTIVE, fiscal titles cancelled
        self.assertEqual(availability.category_remaining(self.early), 2)
        self.assertEqual(set(WalletPass.objects.values_list('desired_state', flat=True)), {'INACTIVE'})
        self.assertEqual(set(FiscalTitle.objects.values_list('status', flat=True)), {'cancelled'})

    def test_partial_refund_by_ticket(self):
        anna = self.order.tickets.get(holder_name='Anna')
        res, create = self.refund({'ticket_codes': [str(anna.ticket_code)], 'reason': 'Malata'})
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(create.call_args.kwargs['amount'], 1500)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_PARTIALLY_REFUNDED)
        anna.refresh_from_db()
        self.assertEqual(anna.status, Ticket.STATUS_REFUNDED)
        self.assertEqual(self.order.tickets.get(holder_name='Bea').status, Ticket.STATUS_VALID)
        # Second refund of the same ticket is refused
        res, _ = self.refund({'ticket_codes': [str(anna.ticket_code)]})
        self.assertEqual(res.status_code, 409)
        # Then the rest
        res, create = self.refund()
        self.assertEqual(create.call_args.kwargs['amount'], 1500)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_REFUNDED)

    def test_partial_refund_amount_only_keeps_tickets(self):
        res, create = self.refund({'amount_cents': 500})
        self.assertEqual(res.status_code, 200)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_PARTIALLY_REFUNDED)
        self.assertEqual(set(self.order.tickets.values_list('status', flat=True)), {Ticket.STATUS_VALID})
        res, _ = self.refund({'amount_cents': 2600})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'invalid_amount')

    def test_gateway_failure_changes_nothing(self):
        import stripe
        with mock.patch('stripe.Refund.create', side_effect=stripe.APIConnectionError('giù')):
            res = self.api.post(f'/api/biglietteria/organizer/orders/{self.order.public_id}/refund/', {}, format='json')
        self.assertEqual(res.status_code, 502)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_PAID)
        self.assertEqual(set(self.order.tickets.values_list('status', flat=True)), {Ticket.STATUS_VALID})
        self.assertEqual(Refund.objects.get().status, Refund.STATUS_FAILED)

    def test_refund_from_stripe_dashboard_webhook(self):
        self.stripe_event('charge.refunded', {'payment_intent': self.order.stripe_payment_intent_id, 'amount_refunded': 3000})
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_REFUNDED)
        self.assertEqual(set(self.order.tickets.values_list('status', flat=True)), {Ticket.STATUS_REFUNDED})
        self.assertEqual(Refund.objects.get().source, Refund.SOURCE_GATEWAY)

    def test_own_refund_not_counted_twice_by_webhook(self):
        self.refund()
        self.stripe_event('charge.refunded', {'payment_intent': self.order.stripe_payment_intent_id, 'amount_refunded': 3000})
        self.order.refresh_from_db()
        self.assertEqual(self.order.refunded_cents, 3000)
        self.assertEqual(Refund.objects.count(), 1)

    def test_refund_duplicate_payment(self):
        self.pay(self.order, intent='pi_doppio')
        dup = PaymentRecord.objects.get(payment_intent_id='pi_doppio')
        with mock.patch('stripe.Refund.create', side_effect=lambda **kw: stripe_refund(kw['amount'])) as create:
            res = self.api.post(f'/api/biglietteria/organizer/payments/{dup.id}/refund/', {}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(create.call_args.kwargs['payment_intent'], 'pi_doppio')
        dup.refresh_from_db()
        self.assertFalse(dup.needs_refund)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_PAID)
        self.assertEqual(self.order.refunded_cents, 0)

    def test_payment_issues_visible_to_who_can_refund(self):
        self.pay(self.order, intent='pi_doppio')
        dup = PaymentRecord.objects.get(payment_intent_id='pi_doppio')
        url = f'/api/biglietteria/organizer/events/{self.event.id}/payment-issues/'
        cashier = make_user('cassa')
        grant(cashier, Perms.TICKETS_REFUND)
        self.api.force_authenticate(cashier)
        res = self.api.get(url)
        self.assertEqual(res.status_code, 200)
        self.assertEqual([(i['payment_id'], i['kind']) for i in res.data['payment_issues']],
                         [(dup.id, PaymentRecord.KIND_DUPLICATE)])
        # stats stay reserved to tickets.sales_view
        self.assertEqual(self.api.get(f'/api/biglietteria/organizer/events/{self.event.id}/stats/').status_code, 403)
        viewer = make_user('analista')
        grant(viewer, Perms.TICKETS_SALES_VIEW)
        self.api.force_authenticate(viewer)
        self.assertEqual(self.api.get(url).status_code, 200)
        for user in (make_user('porta'), None):
            if user:
                grant(user, Perms.TICKETS_SCAN)
            self.api.force_authenticate(user)
            self.assertIn(self.api.get(url).status_code, (401, 403))

    def test_refund_needs_refund_order(self):
        from biglietteria.tests.helpers import expire
        res, _ = self.checkout(self.pre1, 3)
        late = self.order_from(res)
        expire(late)
        self.buy(self.pre1, 3, user=make_user('svelto'))
        self.pay(late)
        late.refresh_from_db()
        self.assertEqual(late.status, Order.STATUS_NEEDS_REFUND)
        self.api.force_authenticate(self.organizer)
        res, create = self.refund(order=late)
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(create.call_args.kwargs['amount'], 6000)
        late.refresh_from_db()
        self.assertEqual(late.status, Order.STATUS_REFUNDED)

    def test_refund_requires_permission(self):
        self.api.force_authenticate(make_user('curioso'))
        res, create = self.refund()
        self.assertEqual(res.status_code, 403)
        create.assert_not_called()
        staff = make_user('cassa')
        grant(staff, Perms.TICKETS_REFUND)
        self.api.force_authenticate(staff)
        res, _ = self.refund()
        self.assertEqual(res.status_code, 200)

    def test_void_ticket(self):
        anna = self.order.tickets.get(holder_name='Anna')
        res = self.api.post(f'/api/biglietteria/organizer/tickets/{anna.ticket_code}/void/', {}, format='json')
        self.assertEqual(res.status_code, 200)
        anna.refresh_from_db()
        self.assertEqual(anna.status, Ticket.STATUS_VOID)

    def test_admin_action_full_refund(self):
        from django.contrib.admin.sites import site
        from django.test import RequestFactory
        from biglietteria.admin import OrderAdmin
        admin_user = make_user('admin', is_staff=True, is_superuser=True)
        request = RequestFactory().post('/admin/')
        request.user = admin_user
        model_admin = OrderAdmin(Order, site)
        with mock.patch('stripe.Refund.create', side_effect=lambda **kw: stripe_refund(kw['amount'])), \
                mock.patch.object(model_admin, 'message_user'):
            model_admin.refund_in_full(request, Order.objects.filter(pk=self.order.pk))
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.STATUS_REFUNDED)


@base_settings
class ScannerTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.order = self.buy(self.early, 2, names=['Anna Bianchi', 'Bea Verdi'])
        self.anna = self.order.tickets.get(holder_name='Anna Bianchi')
        self.bea = self.order.tickets.get(holder_name='Bea Verdi')
        self.door = make_user('porta')
        grant(self.door, Perms.TICKETS_SCAN)
        self.api.force_authenticate(self.door)
        self.base = f'/api/biglietteria/scanner/events/{self.event.id}'

    def scan(self, ticket_or_code):
        code = getattr(ticket_or_code, 'ticket_code', ticket_or_code)
        return self.api.post(f'{self.base}/checkin/', {'ticket_code': str(code)}, format='json')

    def test_scan_id_replay_stays_inside_its_event(self):
        from api.models import Event, TicketCategory
        from biglietteria.models import ScanLog
        body = {'ticket_code': str(self.anna.ticket_code), 'device_id': 'tel-1', 'client_scan_id': 'scan-42'}
        self.assertEqual(self.api.post(f'{self.base}/checkin/', body, format='json').data['result'], 'ok')
        # Same id again on the same event: replay
        r = self.api.post(f'{self.base}/checkin/', body, format='json')
        self.assertTrue(r.data.get('replay'))
        # Another event the door user can scan: the same id must not give back Anna's ticket
        other = Event.objects.create(title='Altra festa', organizer=self.organizer, status='PUBLISHED')
        cat = TicketCategory.objects.create(event=other, name='Ingresso', price=0, total_quantity=5)
        other_ticket = Ticket.objects.create(category=cat, owner=self.buyer, holder_name='Zoe Neri')
        r = self.api.post(f'/api/biglietteria/scanner/events/{other.id}/checkin/',
                          {'ticket_code': str(other_ticket.ticket_code), 'device_id': 'tel-1',
                           'client_scan_id': 'scan-42'}, format='json')
        self.assertNotIn('replay', r.data)
        self.assertEqual(r.data['ticket']['holder_name'], 'Zoe Neri')
        self.assertNotIn('Anna', str(r.data))
        self.assertTrue(ScanLog.objects.filter(event=other, ticket=other_ticket, result='ok').exists())

    def test_double_scan(self):
        r1 = self.scan(self.anna)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.data['result'], 'ok')
        self.assertEqual(r1.data['ticket']['holder_name'], 'Anna Bianchi')
        r2 = self.scan(self.anna)
        self.assertEqual(r2.status_code, 409)
        self.assertEqual(r2.data['result'], 'already_used')
        self.assertEqual(r2.data['first_checked_in_at'], r1.data['ticket']['checked_in_at'])
        self.anna.refresh_from_db()
        self.assertEqual(self.anna.status, Ticket.STATUS_USED)
        self.assertTrue(self.anna.is_checked_in)
        self.assertEqual(self.anna.checked_in_by, self.door)
        self.assertEqual(ScanLog.objects.count(), 2)

    def test_refunded_void_unknown_and_wrong_event(self):
        Ticket.objects.filter(pk=self.anna.pk).update(status=Ticket.STATUS_REFUNDED)
        Ticket.objects.filter(pk=self.bea.pk).update(status=Ticket.STATUS_VOID)
        self.assertEqual(self.scan(self.anna).data['result'], 'refunded')
        self.assertEqual(self.scan(self.bea).data['result'], 'void')
        r = self.scan(uuid.uuid4())
        self.assertEqual((r.status_code, r.data['result']), (404, 'not_found'))
        self.assertEqual(self.scan('non-un-uuid').data['result'], 'not_found')
        from api.models import Event
        other = Event.objects.create(title='Altro', organizer=self.organizer, status='PUBLISHED')
        r = self.api.post(f'/api/biglietteria/scanner/events/{other.id}/checkin/',
                          {'ticket_code': str(self.anna.ticket_code)}, format='json')
        self.assertEqual((r.status_code, r.data['result']), (409, 'wrong_event'))
        self.assertNotIn('ticket', r.data)

    def test_offline_list_and_incremental(self):
        r = self.api.get(f'{self.base}/tickets/')
        self.assertEqual(r.status_code, 200)
        codes = {t['ticket_code'] for t in r.data['tickets']}
        self.assertEqual(codes, {str(self.anna.ticket_code), str(self.bea.ticket_code)})
        self.assertEqual(r.data['tickets'][0]['fiscal_status'], 'to_print')
        since = r.data['server_time']
        self.scan(self.anna)
        r = self.api.get(f'{self.base}/tickets/', {'since': since})
        self.assertEqual([t['ticket_code'] for t in r.data['tickets']], [str(self.anna.ticket_code)])

    def test_search_by_name(self):
        r = self.api.get(f'{self.base}/search/', {'q': 'bianc'})
        self.assertEqual([t['holder_name'] for t in r.data['results']], ['Anna Bianchi'])
        self.assertEqual(self.api.get(f'{self.base}/search/', {'q': 'a'}).status_code, 400)

    def test_offline_sync_with_conflicts(self):
        now = timezone.now()
        # Phone B let Anna in online
        self.scan(self.anna)
        body = {'device_id': 'telefono-A', 'scans': [
            {'ticket_code': str(self.anna.ticket_code), 'scanned_at': (now - timedelta(minutes=5)).isoformat(), 'client_scan_id': 's1'},
            {'ticket_code': str(self.bea.ticket_code), 'scanned_at': (now - timedelta(minutes=3)).isoformat(), 'client_scan_id': 's2'},
            {'ticket_code': str(self.bea.ticket_code), 'scanned_at': (now - timedelta(minutes=1)).isoformat(), 'client_scan_id': 's3'},
            {'ticket_code': str(uuid.uuid4()), 'scanned_at': now.isoformat(), 'client_scan_id': 's4'},
        ]}
        r = self.api.post(f'{self.base}/sync/', body, format='json')
        self.assertEqual(r.status_code, 200)
        by_id = {x['client_scan_id']: x for x in r.data['results']}
        self.assertEqual(by_id['s1']['result'], 'conflict')   # Anna entered twice
        self.assertEqual(by_id['s2']['result'], 'ok')
        self.assertEqual(by_id['s3']['result'], 'conflict')   # Bea scanned twice offline
        self.assertEqual(by_id['s4']['result'], 'not_found')
        self.assertEqual(r.data['summary'], {'conflict': 2, 'ok': 1, 'not_found': 1})
        # First entry time is the earliest one
        self.anna.refresh_from_db()
        self.assertEqual(self.anna.checked_in_at.replace(microsecond=0),
                         (now - timedelta(minutes=5)).replace(microsecond=0))
        # Same batch sent again (phone did not get the answer): nothing counted twice
        r2 = self.api.post(f'{self.base}/sync/', body, format='json')
        self.assertTrue(all(x.get('replay') for x in r2.data['results']))
        self.assertEqual([x['result'] for x in r2.data['results']], [x['result'] for x in r.data['results']])
        self.assertEqual(ScanLog.objects.filter(device_id='telefono-A').count(), 4)

    def test_fiscal_mark_printed(self):
        r = self.api.post(f'{self.base}/fiscal/', {'ticket_code': str(self.anna.ticket_code)}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['fiscal']['status'], 'printed')
        self.assertEqual(r.data['fiscal']['printed_by']['id'], self.door.id)
        r = self.api.post(f'{self.base}/fiscal/', {'ticket_code': str(self.anna.ticket_code)}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'already_printed'))
        # Never blocks the entry
        self.assertEqual(self.scan(self.bea).data['result'], 'ok')
        stats = self.api.get(f'{self.base}/stats/').data
        self.assertEqual(stats['fiscal_printed'], 1)
        self.assertEqual(stats['checked_in_without_fiscal'], 1)

    def test_scanner_permissions(self):
        self.api.force_authenticate(make_user('estraneo'))
        for method, path in (('get', '/tickets/'), ('post', '/checkin/'), ('get', '/search/?q=anna'),
                             ('post', '/sync/'), ('post', '/fiscal/'), ('get', '/stats/')):
            r = getattr(self.api, method)(f'{self.base}{path}', {}, format='json') if method == 'post' else self.api.get(f'{self.base}{path}')
            self.assertEqual(r.status_code, 403, path)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(f'{self.base}/tickets/').status_code, 401)
        # The organizer always can
        self.api.force_authenticate(self.organizer)
        self.assertEqual(self.api.get(f'{self.base}/tickets/').status_code, 200)

    def test_legacy_validate_endpoint_uses_same_checkin(self):
        self.api.force_authenticate(self.organizer)
        r = self.api.post('/api/tickets/validate/', {'ticket_code': str(self.anna.ticket_code)}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['owner_name'], 'Anna Bianchi')
        r = self.api.post('/api/tickets/validate/', {'ticket_code': str(self.anna.ticket_code)}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data['result'], 'already_used')
        Ticket.objects.filter(pk=self.bea.pk).update(status=Ticket.STATUS_REFUNDED)
        r = self.api.post('/api/tickets/validate/', {'ticket_code': str(self.bea.ticket_code)}, format='json')
        self.assertEqual((r.status_code, r.data['result']), (400, 'refunded'))


@base_settings
class StatsTests(TicketingFixture, TestCase):

    def test_sales_stats(self):
        self.buy(self.early, 2)
        self.buy(self.vip, 1)
        self.checkout(self.pre1, 1)  # pending
        t = Ticket.objects.filter(category=self.vip).first()
        Ticket.objects.filter(pk=t.pk).update(status=Ticket.STATUS_USED)
        viewer = make_user('analista')
        grant(viewer, Perms.TICKETS_SALES_VIEW)
        self.api.force_authenticate(viewer)
        r = self.api.get(f'/api/biglietteria/organizer/events/{self.event.id}/stats/')
        self.assertEqual(r.status_code, 200)
        cats = {c['id']: c for c in r.data['categories']}
        self.assertEqual((cats[self.early.id]['sold'], cats[self.early.id]['revenue_cents']), (2, 3000))
        self.assertEqual(cats[self.pre1.id]['reserved'], 1)
        totals = r.data['totals']
        self.assertEqual(totals['sold'], 3)
        self.assertEqual(totals['gross_cents'], 8000)
        self.assertEqual(totals['checked_in'], 1)
        self.assertEqual(totals['capacity_remaining'], 10 - 3 - 1)
        self.assertEqual(r.data['orders_by_status'], {'paid': 2, 'pending': 1})
        self.api.force_authenticate(make_user('nessuno'))
        self.assertEqual(self.api.get(f'/api/biglietteria/organizer/events/{self.event.id}/stats/').status_code, 403)

    def test_orders_list_for_organizer(self):
        self.buy(self.early, 1, names=['Zoe Neri'])
        self.api.force_authenticate(self.organizer)
        r = self.api.get(f'/api/biglietteria/organizer/events/{self.event.id}/orders/', {'q': 'zoe'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 1)
        self.assertEqual(r.data['results'][0]['payments'][0]['kind'], 'primary')
