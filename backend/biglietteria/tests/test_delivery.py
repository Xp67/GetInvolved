"""Outbox email, PDF, signed links, Google Wallet add-on client, ELEFIX gateway, fiscal provider."""
import base64
import io
from datetime import timedelta
from unittest import mock

import requests
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone

from api.models import AppPermission, Role, Ticket
from api.permission_registry import Perms
from api.services.ticket_pdf import generate_tickets_pdf
from biglietteria import fiscale, links, outbox, wallet
from biglietteria.models import FiscalTitle, Order, OutboxEmail, WalletPass

from .helpers import BASE_SETTINGS, ELEFIX_TOKEN, TicketingFixture, base_settings, make_user

ELEFIX = dict(ELEFIX_BASE_URL='http://elefix.test', ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN,
              ELEFIX_INSTANCE_SLUG='busthorror', GOOGLE_WALLET_ENABLED='1')
WALLET = 'http://elefix.test/api/v1/wallet/instances/busthorror/google'


def fake_response(status=200, json=None):
    resp = mock.Mock()
    resp.status_code = status
    resp.json.return_value = json if json is not None else {}
    resp.text = str(json)
    return resp


@base_settings
class OutboxTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        cache.clear()
        self.order = self.buy(self.early, 2, names=['Anna Bianchi', 'Bea Verdi'])
        self.email = OutboxEmail.objects.get(order=self.order)

    def test_nothing_sent_inside_webhook(self):
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(self.email.status, OutboxEmail.STATUS_PENDING)

    def test_send_outbox_command_sends_pdf(self):
        out = io.StringIO()
        call_command('send_outbox', stdout=out)
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_SENT)
        self.assertEqual(len(mail.outbox), 1)
        msg = mail.outbox[0]
        self.assertEqual(msg.to, [self.buyer.email])
        self.assertIn('Halloween 2027', msg.subject)
        name, content, ctype = msg.attachments[0]
        self.assertEqual(ctype, 'application/pdf')
        self.assertTrue(content.startswith(b'%PDF'))
        self.assertIn('/api/biglietteria/links/pdf/', msg.body)
        self.assertNotIn('Google Wallet', msg.body)  # add-on not configured
        # Already sent: a second run does nothing
        call_command('send_outbox', stdout=out)
        self.assertEqual(len(mail.outbox), 1)

    def test_error_then_retry_with_backoff(self):
        with mock.patch('biglietteria.outbox.EmailMultiAlternatives.send', side_effect=OSError('SMTP giù')):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_PENDING)
        self.assertEqual(self.email.attempts, 1)
        self.assertIn('SMTP giù', self.email.last_error)
        self.assertEqual(len(self.email.error_log), 1)
        delay = self.email.next_attempt_at - timezone.now()
        self.assertTrue(timedelta(seconds=50) < delay <= timedelta(minutes=1))
        # Not due yet: nothing happens
        self.assertEqual(outbox.process_outbox(), {})
        # Second failure waits longer
        OutboxEmail.objects.filter(pk=self.email.pk).update(next_attempt_at=timezone.now())
        with mock.patch('biglietteria.outbox.EmailMultiAlternatives.send', side_effect=OSError('ancora giù')):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertTrue(self.email.next_attempt_at - timezone.now() > timedelta(minutes=3))
        # Then it works
        OutboxEmail.objects.filter(pk=self.email.pk).update(next_attempt_at=timezone.now())
        self.assertEqual(outbox.process_outbox(), {'sent': 1})
        self.email.refresh_from_db()
        self.assertEqual((self.email.status, self.email.attempts, len(self.email.error_log)), ('sent', 3, 2))

    @override_settings(BIGLIETTERIA_EMAIL_MAX_ATTEMPTS=2)
    def test_gives_up_after_max_attempts(self):
        with mock.patch('biglietteria.outbox.EmailMultiAlternatives.send', side_effect=OSError('no')):
            outbox.process_outbox()
            OutboxEmail.objects.filter(pk=self.email.pk).update(next_attempt_at=timezone.now())
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_FAILED)

    def test_stuck_sending_row_is_taken_again(self):
        OutboxEmail.objects.filter(pk=self.email.pk).update(status=OutboxEmail.STATUS_SENDING,
                                                            locked_until=timezone.now() - timedelta(minutes=1))
        self.assertEqual(outbox.process_outbox(), {'sent': 1})

    def test_claim_is_exclusive(self):
        now = timezone.now()
        self.assertTrue(outbox._claim(self.email.pk, now))
        self.assertFalse(outbox._claim(self.email.pk, now))

    @override_settings(ELEFIX_EMAIL_ENABLED=True, **ELEFIX)
    def test_elefix_mailer(self):
        with mock.patch('biglietteria.outbox.requests.post',
                        return_value=fake_response(200, {'message_id': 'm_1', 'status': 'sent'})) as post, \
                mock.patch('biglietteria.wallet.requests.request', return_value=fake_response(200, {'active': True})):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual((self.email.status, self.email.provider_message_id), ('sent', 'm_1'))
        url = post.call_args.args[0]
        self.assertEqual(url, 'http://elefix.test/api/v1/mailer/instances/busthorror/send/')
        body = post.call_args.kwargs['json']
        self.assertEqual(post.call_args.kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertEqual(body['category'], 'account')
        self.assertTrue(base64.b64decode(body['attachments'][0]['content_base64']).startswith(b'%PDF'))
        self.assertIn('Aggiungi a Google Wallet', body['html'])  # add-on active
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(ELEFIX_EMAIL_ENABLED=True, **ELEFIX)
    def test_elefix_mailer_rate_limit_and_bad_request(self):
        with mock.patch('biglietteria.outbox.requests.post',
                        return_value=fake_response(429, {'code': 'rate_limited', 'retry_after_seconds': 900})):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_PENDING)
        self.assertTrue(self.email.next_attempt_at - timezone.now() > timedelta(minutes=14))
        OutboxEmail.objects.filter(pk=self.email.pk).update(next_attempt_at=timezone.now())
        with mock.patch('biglietteria.outbox.requests.post',
                        return_value=fake_response(400, {'code': 'invalid_recipient'})):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_FAILED)

    @override_settings(ELEFIX_ENVIRONMENT='staging', STAGING_EMAIL_ALLOWLIST=[])
    def test_staging_does_not_mail_real_customers(self):
        OutboxEmail.objects.filter(pk=self.email.pk).update(to='vero@cliente.it')
        outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_SKIPPED)
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(BIGLIETTERIA_EMAIL_PER_MINUTE=3)
    def test_rate_limit_per_minute(self):
        for _ in range(5):
            outbox.enqueue_order_tickets(self.order)
        self.assertEqual(outbox.process_outbox(), {'sent': 3})
        self.assertEqual(outbox.process_outbox(), {})
        self.assertEqual(OutboxEmail.objects.filter(status='pending').count(), 3)
        # A minute later the rest goes
        OutboxEmail.objects.update(last_attempt_at=timezone.now() - timedelta(seconds=61))
        self.assertEqual(outbox.process_outbox(), {'sent': 3})

    @override_settings(BIGLIETTERIA_EMAIL_PER_DAY=1)
    def test_rate_limit_per_day(self):
        outbox.enqueue_order_tickets(self.order)
        outbox.process_outbox()
        OutboxEmail.objects.update(last_attempt_at=timezone.now() - timedelta(minutes=5))
        self.assertEqual(outbox.process_outbox(), {})

    @override_settings(EMAIL_BACKEND='backend.elefix_email.ElefixEmailBackend', ELEFIX_EMAIL_ENABLED=True, **ELEFIX)
    def test_errors_from_product_elefix_backend(self):
        class ElefixEmailError(Exception):
            def __init__(self, code, retry_after_seconds=None):
                super().__init__(code)
                self.code = code
                self.retry_after_seconds = retry_after_seconds
        with mock.patch('biglietteria.outbox.EmailMultiAlternatives.send', side_effect=ElefixEmailError('rate_limited', 120)), \
                mock.patch('biglietteria.outbox.requests.post') as direct:
            outbox.process_outbox()
        direct.assert_not_called()  # the product backend is used, not the direct client
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_PENDING)
        self.assertTrue(self.email.next_attempt_at - timezone.now() > timedelta(seconds=110))
        OutboxEmail.objects.filter(pk=self.email.pk).update(next_attempt_at=timezone.now(), last_attempt_at=None)
        with mock.patch('biglietteria.outbox.EmailMultiAlternatives.send', side_effect=ElefixEmailError('invalid_recipient')):
            outbox.process_outbox()
        self.email.refresh_from_db()
        self.assertEqual(self.email.status, OutboxEmail.STATUS_FAILED)

    def test_resend_endpoint(self):
        self.api.force_authenticate(self.buyer)
        r = self.api.post(f'/api/biglietteria/orders/{self.order.public_id}/resend-email/')
        self.assertEqual(r.status_code, 202)
        self.assertEqual(OutboxEmail.objects.filter(order=self.order).count(), 2)


@base_settings
class PdfTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        self.order = self.buy(self.early, 2, names=['Anna Bianchi', 'Bea Verdi'])

    def test_pdf_one_page_per_ticket(self):
        pdf = generate_tickets_pdf(list(self.order.tickets.all())).getvalue()
        self.assertTrue(pdf.startswith(b'%PDF'))
        self.assertEqual(pdf.count(b'/Type /Page\n') + pdf.count(b'/Type /Page/') + pdf.count(b'/Type /Page '), 2)

    def test_pdf_content(self):
        from reportlab.pdfgen import canvas
        drawn = []
        orig = canvas.Canvas.drawString, canvas.Canvas.drawCentredString, canvas.Canvas.drawRightString
        with mock.patch.object(canvas.Canvas, 'drawString', lambda s, x, y, t, *a, **k: drawn.append(t) or orig[0](s, x, y, t, *a, **k)), \
                mock.patch.object(canvas.Canvas, 'drawCentredString', lambda s, x, y, t, *a, **k: drawn.append(t) or orig[1](s, x, y, t, *a, **k)), \
                mock.patch.object(canvas.Canvas, 'drawRightString', lambda s, x, y, t, *a, **k: drawn.append(t) or orig[2](s, x, y, t, *a, **k)):
            ticket = self.order.tickets.get(holder_name='Anna Bianchi')
            generate_tickets_pdf([ticket])
        text = ' | '.join(drawn)
        for expected in ('Halloween 2027', 'Anna Bianchi', 'Early bird', '30/10/2027 ore 22:00 - 05:00',
                         'Via dei Morti 13, Torino', '€ 15,00', str(ticket.ticket_code)):
            self.assertIn(expected, text)

    def test_owner_download_and_signed_link(self):
        self.api.force_authenticate(self.buyer)
        r = self.api.get(f'/api/biglietteria/orders/{self.order.public_id}/pdf/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r['Content-Type'], 'application/pdf')
        self.api.force_authenticate(make_user('estraneo'))
        self.assertEqual(self.api.get(f'/api/biglietteria/orders/{self.order.public_id}/pdf/').status_code, 404)
        self.api.force_authenticate(None)
        token = links.order_pdf_token(self.order)
        r = self.client.get(f'/api/biglietteria/links/pdf/{token}/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b'%PDF'))
        self.assertEqual(self.client.get(f'/api/biglietteria/links/pdf/{token}x/').status_code, 404)

    def test_signed_link_expires(self):
        token = links.order_pdf_token(self.order)
        with override_settings(BIGLIETTERIA_LINK_MAX_AGE_DAYS=0):
            with mock.patch('django.core.signing.time.time', return_value=__import__('time').time() + 10):
                self.assertEqual(self.client.get(f'/api/biglietteria/links/pdf/{token}/').status_code, 404)

    def test_legacy_ticket_pdf_endpoint(self):
        ticket = self.order.tickets.first()
        self.api.force_authenticate(self.buyer)
        r = self.api.get(f'/api/tickets/{ticket.id}/download/pdf/')
        self.assertEqual(r.status_code, 200)

    def test_cancelled_tickets_never_get_a_pdf(self):
        from api.services.ticket_pdf import TicketNotValid
        anna = self.order.tickets.get(holder_name='Anna Bianchi')
        other = self.order.tickets.exclude(pk=anna.pk).first()
        for status in (Ticket.STATUS_REFUNDED, Ticket.STATUS_VOID):
            Ticket.objects.filter(pk=anna.pk).update(status=status)
            anna.refresh_from_db()
            self.api.force_authenticate(self.buyer)
            r = self.api.get(f'/api/tickets/{anna.id}/download/pdf/')
            self.assertEqual(r.status_code, 410)
            self.assertEqual((r.data['code'], r.data['status']), ('ticket_not_valid', status))
            with self.assertRaises(TicketNotValid):
                generate_tickets_pdf([anna])
            # The order PDF (logged in and signed link) leaves the cancelled one out
            from reportlab.pdfgen import canvas
            drawn = []
            orig = canvas.Canvas.drawCentredString
            with mock.patch.object(canvas.Canvas, 'drawCentredString',
                                   lambda c, x, y, t, *a, **k: drawn.append(t) or orig(c, x, y, t, *a, **k)), \
                    mock.patch.object(canvas.Canvas, 'drawString',
                                      lambda c, x, y, t, *a, **k: drawn.append(t)):
                generate_tickets_pdf([anna, other])
            self.assertNotIn(str(anna.ticket_code), ' '.join(drawn))
            self.assertIn(str(other.ticket_code), ' '.join(drawn))


@override_settings(**{**BASE_SETTINGS, **ELEFIX})
class WalletTests(TicketingFixture, TestCase):

    def setUp(self):
        super().setUp()
        cache.clear()
        self.order = self.buy(self.early, 1, names=['Anna Bianchi'])
        self.ticket = self.order.tickets.get()

    def test_payload_follows_contract(self):
        payload = wallet.pass_payload(self.ticket)
        self.assertEqual(payload['ticket_code'], str(self.ticket.ticket_code))
        self.assertEqual(payload['barcode_value'], str(self.ticket.ticket_code))
        self.assertEqual((payload['holder_name'], payload['tier'], payload['price'], payload['currency']),
                         ('Anna Bianchi', 'Early bird', '15.00', 'EUR'))
        self.assertEqual(payload['event']['start'], '2027-10-30T22:00:00+02:00')
        self.assertEqual(payload['event']['end'], '2027-10-31T05:00:00+01:00')
        self.assertEqual(payload['event']['id'], str(self.event.id))

    def test_sync_creates_pass_and_saves_url(self):
        responses = [fake_response(200, {'active': True}),
                     fake_response(201, {'object_id': 'obj1', 'save_url': 'https://pay.google.com/gp/v/save/abc'})]
        with mock.patch('biglietteria.wallet.requests.request', side_effect=responses) as req:
            self.assertEqual(wallet.sync_due(), 1)
        method, url = req.call_args_list[1].args[:2]
        self.assertEqual(req.call_args_list[0].args[:2], ('GET', f'{WALLET}/status/'))
        self.assertEqual((method, url), ('POST', f'{WALLET}/passes/'))
        self.assertEqual(req.call_args_list[1].kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertEqual(req.call_args_list[1].kwargs['timeout'], 15)
        wp = WalletPass.objects.get(ticket=self.ticket)
        self.assertEqual((wp.object_id, wp.synced_state), ('obj1', 'ACTIVE'))
        self.api.force_authenticate(self.buyer)
        r = self.api.get(f'/api/biglietteria/tickets/{self.ticket.ticket_code}/wallet/')
        self.assertEqual(r.data, {'available': True, 'save_url': 'https://pay.google.com/gp/v/save/abc'})

    def test_wallet_down_never_blocks_and_retries(self):
        with mock.patch('biglietteria.wallet.requests.request', side_effect=requests.Timeout('5s')):
            self.assertEqual(wallet.sync_due(), 0)  # status unknown: treated as not active
            self.api.force_authenticate(self.buyer)
            r = self.api.get(f'/api/biglietteria/tickets/{self.ticket.ticket_code}/wallet/')
        self.assertEqual(r.status_code, 403)
        cache.clear()
        responses = [fake_response(200, {'active': True}), fake_response(503, {})]
        with mock.patch('biglietteria.wallet.requests.request', side_effect=responses):
            wallet.sync_due()
        wp = WalletPass.objects.get(ticket=self.ticket)
        self.assertEqual(wp.attempts, 1)
        self.assertIn('503', wp.last_error)
        self.assertGreater(wp.next_attempt_at, timezone.now())
        # Sale and entry unaffected
        self.assertEqual(self.ticket.status, Ticket.STATUS_VALID)
        door = self.organizer
        self.api.force_authenticate(door)
        r = self.api.post(f'/api/biglietteria/scanner/events/{self.event.id}/checkin/',
                          {'ticket_code': str(self.ticket.ticket_code)}, format='json')
        self.assertEqual(r.data['result'], 'ok')
        # Later it works
        WalletPass.objects.filter(pk=wp.pk).update(next_attempt_at=timezone.now())
        with mock.patch('biglietteria.wallet.requests.request',
                        return_value=fake_response(200, {'object_id': 'o', 'save_url': 'https://pay.google.com/gp/v/save/x'})):
            wallet.sync_due()
        wp.refresh_from_db()
        self.assertEqual((wp.save_url, wp.attempts, wp.last_error), ('https://pay.google.com/gp/v/save/x', 0, ''))

    def test_addon_inactive_hides_button(self):
        with mock.patch('biglietteria.wallet.requests.request', return_value=fake_response(403, {'code': 'addon_inactive'})):
            self.api.force_authenticate(self.buyer)
            r = self.api.get(f'/api/biglietteria/tickets/{self.ticket.ticket_code}/wallet/')
            self.assertEqual((r.status_code, r.data['available']), (403, False))
            self.assertFalse(self.api.get('/api/biglietteria/config/').data['wallet_available'])

    def test_refund_sets_pass_inactive(self):
        WalletPass.objects.filter(ticket=self.ticket).update(object_id='obj1', synced_state='ACTIVE',
                                                             save_url='https://pay.google.com/gp/v/save/abc')
        from types import SimpleNamespace
        self.api.force_authenticate(self.organizer)
        with mock.patch('stripe.Refund.create', return_value=SimpleNamespace(id='re_1', status='succeeded', amount=1500)):
            self.api.post(f'/api/biglietteria/organizer/orders/{self.order.public_id}/refund/', {}, format='json')
        with mock.patch('biglietteria.wallet.requests.request',
                        return_value=fake_response(200, {'object_id': 'obj1', 'state': 'INACTIVE'})) as req:
            wallet.sync_due()
        self.assertEqual(req.call_args.args[:2], ('PATCH', f'{WALLET}/passes/{self.ticket.ticket_code}/'))
        self.assertEqual(req.call_args.kwargs['json'], {'state': 'INACTIVE'})
        self.assertEqual(WalletPass.objects.get(ticket=self.ticket).synced_state, 'INACTIVE')
        # The signed link no longer opens a pass for a refunded ticket
        token = links.wallet_token(self.ticket)
        self.assertEqual(self.client.get(f'/api/biglietteria/links/wallet/{token}/').status_code, 404)

    @override_settings(GOOGLE_WALLET_STATUS_URL='http://inj.test/s/', GOOGLE_WALLET_PASSES_URL='http://inj.test/p/')
    def test_injected_urls_win(self):
        with mock.patch('biglietteria.wallet.requests.request', return_value=fake_response(200, {'active': True})) as req:
            self.assertTrue(wallet.is_active(use_cache=False))
        self.assertEqual(req.call_args.args[1], 'http://inj.test/s/')
        self.assertEqual(wallet.passes_url(), 'http://inj.test/p/')

    @override_settings(GOOGLE_WALLET_ENABLED='0')
    def test_disabled_means_no_call_at_all(self):
        with mock.patch('biglietteria.wallet.requests.request') as req:
            self.assertFalse(wallet.is_active(use_cache=False))
            self.assertEqual(wallet.sync_due(), 0)
            self.api.force_authenticate(self.buyer)
            r = self.api.get(f'/api/biglietteria/tickets/{self.ticket.ticket_code}/wallet/')
        req.assert_not_called()
        self.assertEqual((r.status_code, r.data['available']), (403, False))

    def test_invalid_payload_is_not_retried_forever(self):
        responses = [fake_response(200, {'active': True}),
                     fake_response(400, {'code': 'invalid_payload', 'errors': {'event.start': ['fuso orario']}})]
        with mock.patch('biglietteria.wallet.requests.request', side_effect=responses):
            wallet.sync_due()
        wp = WalletPass.objects.get(ticket=self.ticket)
        self.assertTrue(wp.rejected)
        self.assertIn('invalid_payload', wp.last_error)
        with mock.patch('biglietteria.wallet.requests.request') as req:
            WalletPass.objects.filter(pk=wp.pk).update(next_attempt_at=timezone.now())
            wallet.sync_due()
        req.assert_not_called()

    def test_patch_after_deactivation_does_not_block_refund(self):
        WalletPass.objects.filter(ticket=self.ticket).update(object_id='obj1', synced_state='ACTIVE')
        from types import SimpleNamespace
        self.api.force_authenticate(self.organizer)
        with mock.patch('stripe.Refund.create', return_value=SimpleNamespace(id='re_1', status='succeeded', amount=1500)):
            r = self.api.post(f'/api/biglietteria/organizer/orders/{self.order.public_id}/refund/', {}, format='json')
        self.assertEqual(r.status_code, 200)
        cache.set(wallet.STATUS_CACHE_KEY, True, 60)
        with mock.patch('biglietteria.wallet.requests.request', return_value=fake_response(403, {'code': 'addon_inactive'})):
            wallet.sync_due()
        wp = WalletPass.objects.get(ticket=self.ticket)
        self.assertEqual(wp.synced_state, 'ACTIVE')
        self.assertIn('add-on non attivo', wp.last_error)
        self.assertGreater(wp.next_attempt_at, timezone.now() + timedelta(hours=1))
        self.ticket.refresh_from_db()
        self.assertEqual(self.ticket.status, Ticket.STATUS_REFUNDED)

    def test_pass_not_found_on_patch_recreated_only_if_active(self):
        WalletPass.objects.filter(ticket=self.ticket).update(object_id='obj1', synced_state='ACTIVE', desired_state='INACTIVE')
        cache.set(wallet.STATUS_CACHE_KEY, True, 60)
        with mock.patch('biglietteria.wallet.requests.request', return_value=fake_response(404, {'code': 'pass_not_found'})):
            wallet.sync_due()
        wp = WalletPass.objects.get(ticket=self.ticket)
        self.assertEqual((wp.object_id, wp.synced_state, wp.rejected), ('', 'INACTIVE', False))

    def test_payload_issuer_and_https_logo(self):
        with override_settings(BIGLIETTERIA_WALLET_ISSUER_NAME='Bus Thorror'):
            payload = wallet.pass_payload(self.ticket)
        self.assertEqual(payload['issuer_name'], 'Bus Thorror')
        self.assertIsNone(payload['event']['logo_url'])


@override_settings(**{**BASE_SETTINGS, **ELEFIX, 'BIGLIETTERIA_PAYMENT_PROVIDER': 'auto', 'STRIPE_SECRET_KEY': ''})
class ElefixGatewayTests(TicketingFixture, TestCase):

    def start(self):
        intent = {'kind': 'payment_intent', 'client_secret': 'pi_9_secret_x', 'payment_intent_id': 'pi_9',
                  'amount_cents': 3000, 'connected_account_id': 'acct_1', 'publishable_key': 'pk_test_1'}
        with mock.patch('biglietteria.payments.requests.post', return_value=fake_response(200, intent)) as post:
            res, _ = self.checkout(self.early, 2)
        return res, post

    def test_checkout_uses_broker(self):
        res, post = self.start()
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data['payment'], {
            'provider': 'elefix', 'flow': 'elements', 'client_secret': 'pi_9_secret_x', 'payment_intent_id': 'pi_9',
            'publishable_key': 'pk_test_1', 'connected_account_id': 'acct_1', 'amount_cents': 3000})
        self.assertEqual(post.call_args.args[0], 'http://elefix.test/api/v1/payments/instances/busthorror/intents/')
        body = post.call_args.kwargs['json']
        order = self.order_from(res)
        self.assertEqual((body['booking_id'], body['amount_cents'], body['intent_type']), (order.id, 3000, 'full'))
        self.assertEqual(order.payment_provider, 'elefix')

    def test_payment_update_issues_tickets_once(self):
        res, _ = self.start()
        order = self.order_from(res)
        body = {'kind': 'payment_succeeded', 'payment_intent_id': 'pi_9', 'external_booking_id': order.id,
                'amount_cents': 3000, 'status': 'succeeded', 'instance_slug': 'busthorror', 'ts': 1}
        self.assertEqual(self.elefix_post(body, bad_signature=True).status_code, 403)
        self.assertEqual(self.elefix_post(body, token='altro').status_code, 403)
        self.assertEqual(Ticket.objects.count(), 0)
        self.assertEqual(self.elefix_post(body).status_code, 200)
        self.assertEqual(self.elefix_post(body).status_code, 200)  # retried by ELEFIX
        order.refresh_from_db()
        self.assertEqual((order.status, order.tickets.count()), (Order.STATUS_PAID, 2))

    def test_crash_halfway_is_rolled_back_and_retry_issues_once(self):
        from biglietteria.models import GatewayEvent, PaymentRecord
        res, _ = self.start()
        order = self.order_from(res)
        body = {'kind': 'payment_succeeded', 'payment_intent_id': 'pi_9', 'amount_cents': 3000,
                'status': 'succeeded', 'instance_slug': 'busthorror'}
        # Tickets and payment already written, then the email queue fails: all of it must go
        with mock.patch('biglietteria.services.outbox.enqueue_order_tickets', side_effect=RuntimeError('a metà')):
            self.assertEqual(self.elefix_post(body).status_code, 500)
        order.refresh_from_db()
        self.assertEqual((order.status, order.tickets.count()), (Order.STATUS_PENDING, 0))
        self.assertEqual(PaymentRecord.objects.count(), 0)
        self.assertEqual(GatewayEvent.objects.count(), 0)
        # ELEFIX retries: processed now, and only once
        self.assertEqual(self.elefix_post(body).json(), {'ok': True})
        self.assertEqual(self.elefix_post(body).json(), {'ok': True, 'duplicate': True})
        order.refresh_from_db()
        self.assertEqual((order.status, order.tickets.count()), (Order.STATUS_PAID, 2))
        self.assertEqual(PaymentRecord.objects.count(), 1)
        self.assertEqual(GatewayEvent.objects.count(), 1)

    def test_body_limit_holds_without_content_length(self):
        import io
        from django.test import RequestFactory
        from biglietteria import webhooks
        big = b'{"kind":"payment_succeeded","x":"' + b'a' * (webhooks.MAX_BODY_BYTES + 10) + b'"}'
        # Declared size: refused before reading
        r = self.client.post('/api/v1/payments/internal/payment-update/', big, content_type='application/json',
                             HTTP_X_ELEFIX_AUTH_TOKEN=ELEFIX_TOKEN)
        self.assertEqual(r.status_code, 413)
        # Chunked / understated: no Content-Length, the stream is longer than the limit
        request = RequestFactory().post('/api/v1/payments/internal/payment-update/', b'',
                                        content_type='application/json', HTTP_X_ELEFIX_AUTH_TOKEN=ELEFIX_TOKEN)
        request.META.pop('CONTENT_LENGTH', None)
        stream = io.BytesIO(big)
        request._stream = stream
        self.assertEqual(webhooks.elefix_payment_update(request).status_code, 413)
        self.assertLessEqual(stream.tell(), webhooks.MAX_BODY_BYTES + 1)  # never read past limit+1
        # A normal body still works
        res, _ = self.start()
        order = self.order_from(res)
        ok = self.elefix_post({'kind': 'payment_succeeded', 'payment_intent_id': 'pi_9', 'amount_cents': 3000,
                               'status': 'succeeded', 'instance_slug': 'busthorror'})
        self.assertEqual(ok.status_code, 200)

    def test_failed_attempt_keeps_order_open(self):
        res, _ = self.start()
        order = self.order_from(res)
        self.elefix_post({'kind': 'payment_failed', 'payment_intent_id': 'pi_9', 'status': 'failed',
                          'failure_reason': 'Carta rifiutata', 'instance_slug': 'busthorror'})
        order.refresh_from_db()
        self.assertEqual((order.status, order.last_payment_error), (Order.STATUS_PENDING, 'Carta rifiutata'))
        self.elefix_post({'kind': 'payment_canceled', 'payment_intent_id': 'pi_9', 'status': 'canceled',
                          'instance_slug': 'busthorror'})
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_FAILED)

    def test_refund_through_broker_and_refund_notification(self):
        res, _ = self.start()
        order = self.order_from(res)
        self.elefix_post({'kind': 'payment_succeeded', 'payment_intent_id': 'pi_9', 'amount_cents': 3000,
                          'status': 'succeeded', 'instance_slug': 'busthorror'})
        self.api.force_authenticate(self.organizer)
        with mock.patch('biglietteria.payments.requests.post',
                        return_value=fake_response(200, {'refund_id': 're_1', 'status': 'succeeded', 'amount_cents': 1500})) as post:
            ticket = order.tickets.first()
            r = self.api.post(f'/api/biglietteria/organizer/orders/{order.public_id}/refund/',
                              {'ticket_codes': [str(ticket.ticket_code)]}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(post.call_args.args[0], 'http://elefix.test/api/v1/payments/instances/busthorror/intents/pi_9/refund/')
        self.assertEqual(post.call_args.kwargs['json'], {'amount_cents': 1500})
        # ELEFIX then reports the refund: already known, nothing doubles
        self.elefix_post({'kind': 'charge_refunded', 'payment_intent_id': 'pi_9', 'status': 'partially_refunded',
                          'refunded_amount_cents': 1500, 'amount_cents': 3000, 'instance_slug': 'busthorror'})
        order.refresh_from_db()
        self.assertEqual((order.status, order.refunded_cents), (Order.STATUS_PARTIALLY_REFUNDED, 1500))


@base_settings
class FiscalProviderTests(TicketingFixture, TestCase):

    @override_settings(TITOLO_FISCALE_MODE='provider')
    def test_provider_failure_retries_and_ticket_stays_valid(self):
        order = self.buy(self.early, 1)
        ticket = order.tickets.get()
        title = ticket.fiscal_title
        self.assertEqual((title.mode, title.status), ('provider', 'pending'))
        backend = fiscale.get_backend()
        self.assertEqual(backend.process_pending(), 1)  # stub: not configured -> error
        title.refresh_from_db()
        self.assertEqual((title.status, title.attempts), ('error', 1))
        self.assertGreater(title.next_attempt_at, timezone.now())
        self.assertEqual(backend.process_pending(), 0)  # not due yet
        ticket.refresh_from_db()
        self.assertEqual(ticket.status, Ticket.STATUS_VALID)

        FiscalTitle.objects.filter(pk=title.pk).update(next_attempt_at=timezone.now())
        client = mock.Mock()
        client.issue.return_value = {'id': 'SIAE-1', 'status': 'emesso', 'data': {'sigillo': 'abc'}}
        fiscale.ProviderBackend(client=client).process_pending()
        title.refresh_from_db()
        self.assertEqual((title.status, title.provider_id, title.provider_data), ('issued', 'SIAE-1', {'sigillo': 'abc'}))

    @override_settings(TITOLO_FISCALE_MODE='provider')
    def test_door_fallback_allowed_in_provider_mode(self):
        order = self.buy(self.early, 1)
        title = fiscale.get_backend().mark_printed(order.tickets.get(), self.organizer)
        self.assertEqual(title.status, 'printed')


class PermissionSeedTests(TestCase):
    def test_ticketing_permissions_seeded_and_given_to_super_admin(self):
        for codename in (Perms.TICKETS_SCAN, Perms.TICKETS_REFUND, Perms.TICKETS_SALES_VIEW):
            perm = AppPermission.objects.get(codename=codename)
            self.assertEqual(perm.category.name, 'Biglietti')
            self.assertTrue(Role.objects.get(name='Super Admin').permissions.filter(pk=perm.pk).exists())
