"""Stripe Connect onboarding proxy (connect.py) with a simulated ELEFIX, the email redirect,
and the online check-in that reuses the phone's client_scan_id."""
from unittest import mock

import requests
from django.test import TestCase, override_settings

from api.models import AppPermission
from api.permission_registry import Perms
from biglietteria.models import ScanLog

from .helpers import BASE_SETTINGS, ELEFIX_TOKEN, TicketingFixture, base_settings, grant, make_user

ELEFIX = dict(ELEFIX_BASE_URL='https://elefix.test', ELEFIX_INSTANCE_SLUG='busthorror',
              ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN, STRIPE_PUBLISHABLE_KEY='pk_test_platform')
BASE = '/api/biglietteria/organizer/payments'


def fake_response(status_code, data):
    resp = mock.Mock()
    resp.status_code = status_code
    resp.json.return_value = data
    return resp


ACCOUNT = {
    'connected': True, 'id': 3, 'stripe_account_id': 'acct_123', 'country': 'IT', 'default_currency': 'eur',
    'charges_enabled': True, 'payouts_enabled': True, 'details_submitted': True, 'onboarding_completed': True,
    'requirements_json': {'currently_due': [], 'past_due': []}, 'is_ready_for_payments': True,
    'active_alerts_count': 0, 'last_synced_at': '2027-10-01T10:00:00Z',
}


@override_settings(**{**BASE_SETTINGS, **ELEFIX})
class ConnectProxyTests(TestCase):

    def setUp(self):
        from rest_framework.test import APIClient
        self.api = APIClient()
        self.manager = make_user('cassiere')
        grant(self.manager, Perms.PAYMENTS_MANAGE)
        self.api.force_authenticate(self.manager)

    def test_permission_seeded(self):
        self.assertTrue(AppPermission.objects.filter(codename='payments.manage', category__name='Pagamenti').exists())

    def test_requires_permission(self):
        self.api.force_authenticate(make_user('curioso'))
        with mock.patch('biglietteria.connect.requests.request') as req:
            for method, path in (('get', 'status/'), ('post', 'connect/'), ('post', 'account-session/'), ('get', 'alerts/')):
                r = getattr(self.api, method)(f'{BASE}/{path}', {}, format='json')
                self.assertEqual(r.status_code, 403, path)
        req.assert_not_called()
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(f'{BASE}/status/').status_code, 401)

    def test_super_admin_allowed(self):
        admin = make_user('capo', is_superuser=True)
        self.api.force_authenticate(admin)
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, ACCOUNT)):
            self.assertEqual(self.api.get(f'{BASE}/status/').status_code, 200)

    def test_status_connected(self):
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, ACCOUNT)) as req:
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['state'], 'connected')
        self.assertTrue(r.data['available'])
        self.assertEqual(r.data['stripe_account_id'], 'acct_123')
        self.assertEqual(r.data['publishable_key'], 'pk_test_platform')
        self.assertNotIn('requirements_json', r.data)
        args, kwargs = req.call_args
        self.assertEqual(args, ('GET', 'https://elefix.test/api/v1/payments/instances/busthorror/connect/'))
        self.assertEqual(kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertTrue(kwargs['timeout'])

    def test_status_platform_account(self):
        platform = {**ACCOUNT, 'is_platform': True, 'stripe_account_id': 'platform:busthorror:live'}
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, platform)):
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['state'], 'connected')
        self.assertTrue(r.data['platform_account'])
        self.assertIsNone(r.data['stripe_account_id'])

    def test_status_incomplete_and_not_connected(self):
        incomplete = {**ACCOUNT, 'charges_enabled': False, 'details_submitted': False, 'is_ready_for_payments': False,
                      'requirements_json': {'currently_due': ['external_account'], 'past_due': []}}
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, incomplete)):
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual(r.data['state'], 'incomplete')
        self.assertEqual(r.data['requirements']['currently_due'], ['external_account'])
        with mock.patch('biglietteria.connect.requests.request',
                        return_value=fake_response(200, {'connected': False, 'stripe_account_id': None})):
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual((r.data['state'], r.data['connected']), ('not_connected', False))

    def test_status_when_elefix_down_or_missing_is_a_state(self):
        with mock.patch('biglietteria.connect.requests.request', side_effect=requests.ConnectionError('giù')):
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data['available'], r.data['state'], r.data['reason']), (False, 'unavailable', 'elefix_unreachable'))
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(500, {})):
            r = self.api.get(f'{BASE}/status/')
        self.assertEqual((r.data['available'], r.data['reason']), (False, 'elefix_error'))
        with override_settings(ELEFIX_BASE_URL=''), mock.patch('biglietteria.connect.requests.request') as req:
            r = self.api.get(f'{BASE}/status/')
            req.assert_not_called()
        self.assertEqual((r.data['available'], r.data['reason']), (False, 'not_configured'))

    def test_connect_creates_account(self):
        created = {**ACCOUNT, 'created': True, 'charges_enabled': False, 'details_submitted': False,
                   'is_ready_for_payments': False}
        created.pop('connected')
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(201, created)) as req:
            r = self.api.post(f'{BASE}/connect/', {}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual((r.data['state'], r.data['created']), ('incomplete', True))
        self.assertEqual(req.call_args.args[0], 'POST')
        # Idempotent on ELEFIX: 200 with the existing account
        with mock.patch('biglietteria.connect.requests.request',
                        return_value=fake_response(200, {**ACCOUNT, 'created': False})):
            r = self.api.post(f'{BASE}/connect/', {}, format='json')
        self.assertEqual((r.status_code, r.data['state']), (200, 'connected'))

    def test_connect_errors(self):
        with mock.patch('biglietteria.connect.requests.request', side_effect=requests.Timeout('lento')):
            r = self.api.post(f'{BASE}/connect/', {}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (502, 'elefix_unreachable'))
        with mock.patch('biglietteria.connect.requests.request',
                        return_value=fake_response(502, {'code': 'stripe_error', 'detail': 'sk_live_segreto'})):
            r = self.api.post(f'{BASE}/connect/', {}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (502, 'elefix_error'))
        self.assertNotIn('sk_live', str(r.data))
        with override_settings(ELEFIX_INSTANCE_AUTH_TOKEN=''):
            r = self.api.post(f'{BASE}/connect/', {}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (503, 'not_configured'))

    def test_account_session(self):
        session = {'client_secret': 'accs_secret_abc', 'expires_at': 1790000000}
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, session)) as req:
            r = self.api.post(f'{BASE}/account-session/', {'components': ['account_onboarding']}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['client_secret'], 'accs_secret_abc')
        self.assertEqual(r.data['publishable_key'], 'pk_test_platform')
        self.assertEqual(req.call_args.args[1],
                         'https://elefix.test/api/v1/payments/instances/busthorror/connect/account-session/')
        self.assertEqual(req.call_args.kwargs['json'], {'components': ['account_onboarding']})
        # Default component
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, session)) as req:
            self.api.post(f'{BASE}/account-session/', {}, format='json')
        self.assertEqual(req.call_args.kwargs['json'], {'components': ['account_onboarding']})

    def test_account_session_rejects_unknown_components_and_maps_409(self):
        with mock.patch('biglietteria.connect.requests.request') as req:
            r = self.api.post(f'{BASE}/account-session/', {'components': ['issuing_card']}, format='json')
            req.assert_not_called()
        self.assertEqual((r.status_code, r.data['code']), (400, 'invalid_components'))
        with mock.patch('biglietteria.connect.requests.request',
                        return_value=fake_response(409, {'detail': 'Istanza non ancora collegata'})):
            r = self.api.post(f'{BASE}/account-session/', {'components': ['account_onboarding']}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'not_connected'))

    def test_alerts(self):
        alerts = {'results': [{'id': 42, 'kind': 'requirements_due', 'severity': 'warning', 'title': 'Documenti',
                               'body': 'Serve il conto', 'stripe_surface': 'account-management',
                               'relay_url': 'https://elefix.test/relay', 'is_active': True, 'external_ref': '',
                               'created_at': '2027-10-01T10:00:00Z'}]}
        with mock.patch('biglietteria.connect.requests.request', return_value=fake_response(200, alerts)):
            r = self.api.get(f'{BASE}/alerts/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['results'][0]['title'], 'Documenti')
        self.assertNotIn('external_ref', r.data['results'][0])
        with mock.patch('biglietteria.connect.requests.request', side_effect=requests.ConnectionError()):
            r = self.api.get(f'{BASE}/alerts/')
        self.assertEqual((r.status_code, r.data['available'], r.data['results']), (200, False, []))


class LegacyPaymentsRedirectTests(TestCase):

    def test_redirects_to_panel_payments_page(self):
        r = self.client.get('/admin-panel/impostazioni/pagamenti')
        self.assertEqual(r.status_code, 302)
        self.assertEqual(r['Location'], '/gestione/dashboard?section=pagamenti')

    def test_keeps_known_stripe_surface_only(self):
        r = self.client.get('/admin-panel/impostazioni/pagamenti/?stripe_surface=account_management')
        self.assertEqual(r['Location'], '/gestione/dashboard?section=pagamenti&stripe_surface=account_management')
        r = self.client.get('/admin-panel/impostazioni/pagamenti?stripe_surface=https://evil.test')
        self.assertEqual(r['Location'], '/gestione/dashboard?section=pagamenti')


@base_settings
class OnlineCheckinClientScanIdTests(TicketingFixture, TestCase):
    """The phone timed out on the online check-in and queued the scan: the sync must not
    report a conflict for an entry the server had already recorded."""

    def test_sync_replays_online_scan_with_same_client_scan_id(self):
        order = self.buy(self.early, 1, names=['Anna Bianchi'])
        ticket = order.tickets.get()
        door = make_user('porta')
        grant(door, Perms.TICKETS_SCAN)
        self.api.force_authenticate(door)
        base = f'/api/biglietteria/scanner/events/{self.event.id}'
        r = self.api.post(f'{base}/checkin/', {'ticket_code': str(ticket.ticket_code), 'device_id': 'porta-1',
                                               'client_scan_id': 'scan-1'}, format='json')
        self.assertEqual((r.status_code, r.data['result']), (200, 'ok'))
        r = self.api.post(f'{base}/sync/', {'device_id': 'porta-1', 'scans': [
            {'ticket_code': str(ticket.ticket_code), 'scanned_at': '2027-10-30T22:10:00+01:00', 'client_scan_id': 'scan-1'},
        ]}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['results'][0]['result'], 'ok')
        self.assertTrue(r.data['results'][0]['replay'])
        self.assertEqual(ScanLog.objects.filter(ticket=ticket).count(), 1)
