"""PR dashboard, leaderboard, clicks, QR, payouts and the organizer panel API."""
import json

from django.core.cache import cache
from django.test import TestCase, override_settings

from api.models import Role
from pr import services
from pr.models import PrClickDaily, PrCommission, PrEventRule, PrPayout, PrPayoutDetails

from .helpers import VALID_CF, VALID_IBAN, PrFixture, base_settings, grant_pr_manage, make_user

PAYOUT_BODY = {'full_name': 'Giulia Bianchi', 'fiscal_code': VALID_CF, 'address': 'Via Roma 1, Torino',
               'iban': VALID_IBAN, 'accept_occasional': True}


@base_settings
class PrivacyTests(PrFixture, TestCase):
    """The PR sees numbers only: never data of the customers they brought."""

    def test_no_customer_data_in_pr_endpoints(self):
        order = self.buy_with(self.early, 2, names=['Anna Verdi', 'Bea Neri'])
        self.api.force_authenticate(self.pr_user)
        bodies = []
        for url in ('/api/pr/me/', f'/api/pr/leaderboard/?event={self.event.id}'):
            r = self.api.get(url)
            self.assertEqual(r.status_code, 200, r.data)
            bodies.append(json.dumps(r.data, default=str))
        r = self.api.get('/api/biglietteria/pr-codes/validate/', {'code': 'GIULIA10', 'event': self.event.id})
        bodies.append(json.dumps(r.data, default=str))
        text = ' '.join(bodies)
        for secret in (self.buyer.email, self.buyer.first_name, self.buyer.last_name, self.buyer.username,
                       'Anna', 'Bea', order.reference, str(order.public_id),
                       *[str(t.ticket_code) for t in order.tickets.all()]):
            self.assertNotIn(secret, text)
        me = json.loads(bodies[0])
        self.assertEqual(me['totals']['tickets_sold'], 2)
        self.assertEqual(me['events'][0]['tickets_sold'], 2)

    def test_pr_endpoints_need_login(self):
        for url in ('/api/pr/me/', '/api/pr/me/qr/', f'/api/pr/leaderboard/?event={self.event.id}'):
            self.assertEqual(self.api.get(url).status_code, 401, url)


@base_settings
class DashboardTests(PrFixture, TestCase):

    def test_me_for_non_pr(self):
        self.api.force_authenticate(self.buyer)
        r = self.api.get('/api/pr/me/')
        self.assertEqual((r.data['is_pr'], r.data['profile']), (False, None))

    def test_me_numbers_and_rules(self):
        self.buy_with(self.early, 2)
        self.api.force_authenticate(self.pr_user)
        r = self.api.get('/api/pr/me/')
        self.assertEqual(r.data['profile']['code'], 'GIULIA10')
        ev = r.data['events'][0]
        self.assertEqual(ev['rules']['discount']['label'], '-10%')
        self.assertEqual((ev['tickets_sold'], ev['commission_accrued_cents'], ev['rank']), (2, 200, 1))
        self.assertEqual(r.data['payout']['payable_cents'], 0)
        self.assertFalse(r.data['payout']['can_request'])

    def test_hide_from_leaderboard(self):
        self.api.force_authenticate(self.pr_user)
        r = self.api.patch('/api/pr/me/', {'show_in_leaderboard': False}, format='json')
        self.assertEqual(r.status_code, 200)
        self.buy_with(self.early, 1)
        self.assertEqual(services.leaderboard(self.event)['top'], [])

    def test_leaderboard(self):
        u2, p2 = self.make_pr('LUPO2027', nickname='Lupo')
        u3, p3 = self.make_pr('CORVO27', nickname='Corvo')
        self.buy_with(self.early, 1)                 # Giulia 1
        self.buy_with(self.early, 1, code='LUPO2027')  # Lupo 1
        self.buy_with(self.pre1, 3, code='CORVO27')  # Corvo 3
        services.set_suspended(p3, False)
        self.api.force_authenticate(u2)
        r = self.api.get(f'/api/pr/leaderboard/?event={self.event.id}')
        top = r.data['top']
        self.assertEqual([(x['rank'], x['nickname'], x['tickets']) for x in top][0], (1, 'Corvo', 3))
        self.assertEqual(sorted(x['rank'] for x in top), [1, 2, 2])
        self.assertEqual(set(top[0].keys()), {'rank', 'nickname', 'tickets', 'is_me'})
        self.assertEqual(r.data['me']['nickname'], 'Lupo')
        # Suspended PRs leave the leaderboard
        services.set_suspended(p3, True)
        self.assertEqual(services.leaderboard(self.event)['participants'], 2)

    def test_clicks(self):
        cache.clear()
        for _ in range(3):
            r = self.client.post('/api/pr/clicks/', {'code': 'giulia10'}, content_type='application/json')
            self.assertEqual(r.status_code, 204)
        r = self.client.post('/api/pr/clicks/', {'code': 'NONESISTE'}, content_type='application/json')
        self.assertEqual(r.status_code, 204)
        self.assertEqual(services.clicks(self.profile), 3)
        self.assertEqual(PrClickDaily.objects.count(), 1)
        with override_settings(PR={'RATES': {'click_ip': '1/min'}}):
            cache.clear()
            self.client.post('/api/pr/clicks/', {'code': 'GIULIA10'}, content_type='application/json')
            r = self.client.post('/api/pr/clicks/', {'code': 'GIULIA10'}, content_type='application/json')
        self.assertEqual(r.status_code, 429)
        cache.clear()

    def test_qr(self):
        self.api.force_authenticate(self.pr_user)
        r = self.api.get('/api/pr/me/qr/', {'origin': 'https://front.test'})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['url'], 'https://front.test/?pr=GIULIA10')
        self.assertIn('<svg', r.data['svg'])
        r = self.api.get('/api/pr/me/qr/', {'origin': 'https://truffa.example'})
        self.assertEqual(r.status_code, 400)
        r = self.api.get('/api/pr/me/qr/', {'origin': 'https://front.test/altro'})
        self.assertEqual(r.status_code, 400)


@base_settings
class PayoutTests(PrFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.rule.commission_cents = 1000
        self.rule.save()

    def request_payout(self, body=None, user=None):
        self.api.force_authenticate(user or self.pr_user)
        return self.api.post('/api/pr/me/payout-request/', body or PAYOUT_BODY, format='json')

    def test_not_before_event_and_threshold(self):
        self.buy_with(self.early, 2)
        r = self.request_payout()
        self.assertEqual((r.status_code, r.data['code']), (409, 'below_threshold'))
        self.assertFalse(PrPayoutDetails.objects.exists())

    def test_below_threshold(self):
        self.buy_with(self.early, 1)
        self.event_in_the_past()
        r = self.request_payout()
        self.assertEqual(r.data['code'], 'below_threshold')

    def test_csv_export_neutralises_formulas(self):
        self.buy_with(self.early, 2)
        self.event_in_the_past()
        r = self.request_payout({**PAYOUT_BODY, 'full_name': '=HYPERLINK("http://x","clic")',
                                 'address': '@SUM(1+1)'})
        self.assertEqual(r.status_code, 201, r.data)
        manager = make_user('gestore')
        grant_pr_manage(manager)
        self.api.force_authenticate(manager)
        csv_text = self.api.get('/api/pr/admin/payouts/export.csv').content.decode('utf-8-sig')
        self.assertIn("'=HYPERLINK", csv_text)
        self.assertIn("'@SUM", csv_text)
        self.assertNotIn(';=HYPERLINK', csv_text)

    def test_leaderboard_only_for_public_events(self):
        u2, _ = self.make_pr('LUPO2027', nickname='Lupo')
        self.api.force_authenticate(u2)
        self.event.status = 'DRAFT'
        self.event.save()
        r = self.api.get(f'/api/pr/leaderboard/?event={self.event.id}')
        self.assertEqual(r.status_code, 404)

    def test_request_validates_data(self):
        self.buy_with(self.early, 2)
        self.event_in_the_past()
        r = self.request_payout({**PAYOUT_BODY, 'iban': 'IT00X0000000000000000000000'})
        self.assertEqual(r.status_code, 400)
        self.assertIn('iban', r.data)
        r = self.request_payout({**PAYOUT_BODY, 'fiscal_code': 'ABC'})
        self.assertIn('fiscal_code', r.data)
        r = self.request_payout({**PAYOUT_BODY, 'accept_occasional': False})
        self.assertEqual(r.data['code'], 'occasional_required')

    def test_request_and_pay(self):
        self.buy_with(self.early, 2)
        self.event_in_the_past()
        r = self.request_payout()
        self.assertEqual(r.status_code, 201, r.data)
        me = self.api.get('/api/pr/me/').data['payout']
        self.assertEqual(me['payable_cents'], 2000)
        self.assertEqual(me['details']['iban'], 'IT60' + '*' * 19 + '3456')
        self.assertNotIn(VALID_CF, json.dumps(me, default=str))

        manager = make_user('gestore')
        grant_pr_manage(manager)
        self.api.force_authenticate(manager)
        csv_text = self.api.get('/api/pr/admin/payouts/export.csv').content.decode('utf-8-sig')
        self.assertIn(VALID_IBAN, csv_text)
        self.assertIn('20,00', csv_text)
        r = self.api.post(f'/api/pr/admin/profiles/{self.profile.id}/mark-paid/', {'reference': 'CRO123'},
                          format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['amount_cents'], 2000)
        payout = PrPayout.objects.get()
        self.assertEqual((payout.status, payout.reference), (PrPayout.STATUS_PAID, 'CRO123'))
        self.assertEqual(PrCommission.objects.filter(status=PrCommission.STATUS_PAID, payout=payout).count(), 2)
        csv_text = self.api.get('/api/pr/admin/payouts/export.csv').content.decode('utf-8-sig')
        self.assertNotIn(VALID_IBAN, csv_text)
        r = self.api.post(f'/api/pr/admin/profiles/{self.profile.id}/mark-paid/', {}, format='json')
        self.assertEqual(r.status_code, 409)
        self.api.force_authenticate(self.pr_user)
        me = self.api.get('/api/pr/me/').data
        self.assertEqual(me['totals']['commission_paid_cents'], 2000)
        self.assertEqual(me['payout']['history'][0]['amount_cents'], 2000)


@base_settings
class AdminTests(PrFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.manager = make_user('gestore')
        grant_pr_manage(self.manager)

    ADMIN_URLS = ('/api/pr/admin/profiles/', '/api/pr/admin/events/', '/api/pr/admin/payouts/',
                  '/api/pr/admin/payouts/export.csv')

    def test_permissions(self):
        urls = self.ADMIN_URLS + (f'/api/pr/admin/profiles/{self.profile.id}/',
                                  f'/api/pr/admin/events/{self.event.id}/rule/',
                                  f'/api/pr/admin/events/{self.event.id}/summary/')
        # A PR, a customer and the event organizer without pr.manage: refused
        for user in (self.pr_user, self.buyer, self.organizer):
            self.api.force_authenticate(user)
            for url in urls:
                self.assertEqual(self.api.get(url).status_code, 403, (user, url))
            r = self.api.post(f'/api/pr/admin/profiles/{self.profile.id}/suspend/', {}, format='json')
            self.assertEqual(r.status_code, 403)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(self.ADMIN_URLS[0]).status_code, 401)
        self.api.force_authenticate(self.manager)
        for url in urls:
            self.assertEqual(self.api.get(url).status_code, 200, url)
        admin = make_user('capo')
        admin.roles.add(Role.objects.get_or_create(name='Super Admin')[0])
        self.api.force_authenticate(admin)
        self.assertEqual(self.api.get(self.ADMIN_URLS[0]).status_code, 200)

    def test_list_with_numbers(self):
        self.buy_with(self.early, 2)
        self.api.force_authenticate(self.manager)
        r = self.api.get('/api/pr/admin/profiles/', {'search': 'giulia'})
        self.assertEqual(r.data['count'], 1)
        row = r.data['results'][0]
        self.assertEqual((row['code'], row['tickets_sold'], row['commission_accrued_cents']), ('GIULIA10', 2, 200))
        r = self.api.get('/api/pr/admin/profiles/', {'event': self.event.id})
        self.assertEqual(r.data['results'][0]['tickets_sold'], 2)

    def test_suspend_and_reactivate(self):
        self.api.force_authenticate(self.manager)
        r = self.api.post(f'/api/pr/admin/profiles/{self.profile.id}/suspend/', {'reason': 'coupon'}, format='json')
        self.assertEqual(r.data['status'], 'suspended')
        self.assertEqual(self.validate('GIULIA10').data['reason'], 'inactive')
        self.api.force_authenticate(self.manager)
        r = self.api.post(f'/api/pr/admin/profiles/{self.profile.id}/reactivate/', {}, format='json')
        self.assertEqual(r.data['status'], 'active')
        self.assertTrue(self.validate('GIULIA10').data['valid'])

    def test_rule_edit(self):
        self.api.force_authenticate(self.manager)
        r = self.api.put(f'/api/pr/admin/events/{self.event.id}/rule/', {
            'enabled': True, 'discount_type': 'fixed', 'discount_value': '3.00', 'fixed_scope': 'order',
            'max_discount_cents': 0, 'discount_categories': [self.early.id, self.pre1.id],
            'commission_cents': 150, 'commission_levels': [{'from_ticket': 11, 'commission_cents': 200}],
        }, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.rule.refresh_from_db()
        self.assertEqual((self.rule.discount_type, self.rule.commission_cents), ('fixed', 150))
        self.assertEqual(set(self.rule.discount_categories.values_list('id', flat=True)), {self.early.id, self.pre1.id})
        self.assertEqual(self.rule.commission_levels, [{'from_ticket': 11, 'commission_cents': 200}])
        self.assertEqual(len(r.data['categories']), 4)
        # Validation
        r = self.api.put(f'/api/pr/admin/events/{self.event.id}/rule/',
                         {'discount_type': 'percent', 'discount_value': '150'}, format='json')
        self.assertEqual(r.status_code, 400)
        from api.models import Event, TicketCategory
        other = Event.objects.create(title='Altra', organizer=self.organizer)
        foreign = TicketCategory.objects.create(event=other, name='X', price=10, total_quantity=1)
        r = self.api.put(f'/api/pr/admin/events/{self.event.id}/rule/', {'discount_categories': [foreign.id]},
                         format='json')
        self.assertEqual(r.status_code, 400)

    def test_rule_created_from_scratch(self):
        from api.models import Event
        other = Event.objects.create(title='Nuova', organizer=self.organizer, status='PUBLISHED')
        self.api.force_authenticate(self.manager)
        r = self.api.get(f'/api/pr/admin/events/{other.id}/rule/')
        self.assertIsNone(r.data['rule'])
        r = self.api.put(f'/api/pr/admin/events/{other.id}/rule/', {'enabled': True, 'commission_cents': 50},
                         format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(PrEventRule.objects.get(event=other).discount_type, 'none')

    def test_summary_with_and_without_pr(self):
        self.buy_with(self.early, 2)
        self.buy(self.pre1, 1)
        self.api.force_authenticate(self.manager)
        r = self.api.get(f'/api/pr/admin/events/{self.event.id}/summary/')
        self.assertEqual((r.data['tickets_total'], r.data['tickets_with_pr'], r.data['tickets_without_pr']), (3, 2, 1))
        self.assertEqual(r.data['discount_given_cents'], 300)

    def test_payout_details_only_with_pr_manage(self):
        self.rule.commission_cents = 1500
        self.rule.save()
        self.buy_with(self.early, 2)
        self.event_in_the_past()
        self.api.force_authenticate(self.pr_user)
        self.assertEqual(self.api.post('/api/pr/me/payout-request/', PAYOUT_BODY, format='json').status_code, 201)
        self.api.force_authenticate(self.manager)
        r = self.api.get(f'/api/pr/admin/profiles/{self.profile.id}/')
        self.assertEqual(r.data['payout_details']['iban'], VALID_IBAN)
        self.assertIsNotNone(r.data['payout_requested_at'])
        self.api.force_authenticate(self.organizer)
        self.assertEqual(self.api.get(f'/api/pr/admin/profiles/{self.profile.id}/').status_code, 403)
