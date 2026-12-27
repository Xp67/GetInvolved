import hashlib
import hmac
import json
from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone

from api.models import Role, Ticket
from biglietteria.models import Order, OutboxEmail
from biglietteria.services import expire_stale_orders
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, base_settings, expire, make_user

from .models import ImpostazioniBonifico, Movimento

OB = dict(OPEN_BANKING_ENABLED='1', OPEN_BANKING_ENVIRONMENT='sandbox', ELEFIX_BASE_URL='https://elefix.test',
          ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN, ELEFIX_INSTANCE_SLUG='bh')
CALLBACK = dict(ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN)


def risposta(status, body):
    r = mock.Mock(status_code=status)
    r.json.return_value = body
    return r


@base_settings
class BonificiBase(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        self.admin = make_user('admin')
        self.admin.roles.add(Role.objects.get(name='Super Admin'))
        imp = ImpostazioniBonifico.load()
        imp.attivo, imp.intestatario, imp.iban, imp.giorni_per_pagare = True, 'Bus Thorror APS', 'IT60X0542811101000000123456', 3
        imp.save()

    def ordine_bonifico(self, category=None, qty=2, **kw):
        res, create = self.checkout(category or self.early, qty, metodo='bonifico', **kw)
        self.assertEqual(res.status_code, 201, res.data)
        create.assert_not_called()  # niente Stripe
        return self.order_from(res), res.data['payment']

    def push(self, transactions, token=ELEFIX_TOKEN, bad=False):
        raw = json.dumps({'environment': 'sandbox', 'transactions': transactions}, separators=(',', ':'), sort_keys=True).encode()
        sig = hmac.new(token.encode(), raw, hashlib.sha256).hexdigest() if not bad else '0' * 64
        return self.client.post('/api/v1/banking/internal/transactions/', raw, content_type='application/json',
                                HTTP_X_ELEFIX_AUTH_TOKEN=token, HTTP_X_ELEFIX_SIGNATURE=f'sha256={sig}')

    def tx(self, order, amount=None, ext='e1', causale=None):
        return {'external_id': ext, 'amount_cents': order.total_cents if amount is None else amount, 'currency': 'EUR',
                'value_date': '2027-10-01', 'causale': causale if causale is not None else f'Bonifico biglietti {order.reference} grazie',
                'counterparty_name': 'Anna Bianchi', 'counterparty_iban': 'IT00X0000000000000000000000'}


class CheckoutBonificoTests(BonificiBase):
    def test_riserva_con_causale_e_scadenza(self):
        order, payment = self.ordine_bonifico()
        self.assertEqual((order.payment_provider, order.status), ('bonifico', 'pending'))
        self.assertGreater(order.expires_at, timezone.now() + timedelta(days=2, hours=23))
        self.assertEqual(payment['flow'], 'bonifico')
        self.assertEqual(payment['causale'], f'BIGLIETTI {order.reference}')
        self.assertEqual(payment['iban'], 'IT60X0542811101000000123456')
        self.assertEqual(payment['amount_cents'], 3000)
        self.assertEqual(Ticket.objects.count(), 0)
        # I posti sono tenuti: la fascia early (2 posti) risulta esaurita
        offerta = self.client.get(f'/api/biglietteria/events/{self.event.id}/offer/').json()
        early = next(c for c in offerta['categories'] if c['id'] == self.early.id)
        self.assertEqual(early['remaining'], 0)

    def test_istruzioni_di_nuovo_dalla_pagina_ordine(self):
        order, _ = self.ordine_bonifico()
        self.api.force_authenticate(self.buyer)
        r = self.api.post(f'/api/biglietteria/orders/{order.public_id}/payment/')
        self.assertEqual((r.status_code, r.data['payment']['flow'], r.data['order']['payment_provider']),
                         (200, 'bonifico', 'bonifico'))

    def test_non_attivo(self):
        ImpostazioniBonifico.objects.filter(pk=1).update(attivo=False)
        res, _ = self.checkout(self.early, 1, metodo='bonifico')
        self.assertEqual((res.status_code, res.data['code']), (409, 'bonifico_non_disponibile'))
        self.assertFalse(self.client.get('/api/biglietteria/config/').json()['bonifico_available'])

    def test_config(self):
        cfg = self.client.get('/api/biglietteria/config/').json()
        self.assertEqual((cfg['bonifico_available'], cfg['bonifico_days']), (True, 3))

    def test_scadenza_libera_i_posti(self):
        order, _ = self.ordine_bonifico()
        expire(order)
        expire_stale_orders()
        order.refresh_from_db()
        self.assertEqual(order.status, 'expired')


class WebhookTests(BonificiBase):
    @override_settings(**CALLBACK)
    def test_firma_obbligatoria(self):
        order, _ = self.ordine_bonifico()
        self.assertEqual(self.push([self.tx(order)], bad=True).status_code, 403)
        self.assertEqual(self.push([self.tx(order)], token='altro').status_code, 403)
        self.assertEqual(Movimento.objects.count(), 0)

    @override_settings(**CALLBACK)
    def test_abbina_ed_emette_idempotente(self):
        order, _ = self.ordine_bonifico()
        r = self.push([self.tx(order)])
        self.assertEqual((r.status_code, r.json()['new']), (200, 1))
        order.refresh_from_db()
        self.assertEqual(order.status, 'paid')
        self.assertEqual(order.tickets.count(), 2)
        self.assertEqual(OutboxEmail.objects.filter(order=order).count(), 1)
        mov = Movimento.objects.get()
        self.assertEqual((mov.esito, mov.ordine_id), ('abbinato', order.pk))
        # Stesso movimento di nuovo (letture sovrapposte): niente doppioni
        r = self.push([self.tx(order)])
        self.assertEqual(r.json()['new'], 0)
        self.assertEqual(order.payments.count(), 1)

    @override_settings(**CALLBACK)
    def test_importo_diverso_da_verificare(self):
        order, _ = self.ordine_bonifico()
        self.push([self.tx(order, amount=2000)])
        order.refresh_from_db()
        self.assertEqual(order.status, 'pending')
        mov = Movimento.objects.get()
        self.assertEqual(mov.esito, 'da_verificare')
        self.assertIn('atteso 30.00', mov.nota)

    @override_settings(**CALLBACK)
    def test_causale_senza_ordine(self):
        self.push([{'external_id': 'x', 'amount_cents': 500, 'causale': 'Affitto ottobre', 'currency': 'EUR'}])
        self.assertEqual(Movimento.objects.get().esito, 'non_trovato')

    @override_settings(**CALLBACK)
    def test_bonifico_dopo_la_scadenza_con_posti(self):
        order, _ = self.ordine_bonifico()
        expire(order)
        expire_stale_orders()
        self.push([self.tx(order)])
        order.refresh_from_db()
        self.assertEqual(order.status, 'paid')

    @override_settings(**CALLBACK)
    def test_bonifico_dopo_la_scadenza_senza_posti(self):
        order, _ = self.ordine_bonifico()
        expire(order)
        expire_stale_orders()
        self.buy(self.early, 2, user=make_user('altro'))
        self.push([self.tx(order)])
        order.refresh_from_db()
        self.assertEqual(order.status, 'needs_refund')
        self.assertEqual(Movimento.objects.get().esito, 'da_verificare')


class StaffTests(BonificiBase):
    def test_segna_come_pagato_fallback(self):
        order, _ = self.ordine_bonifico()
        self.api.force_authenticate(self.admin)
        lista = self.api.get('/api/bonifici/ordini/')
        self.assertEqual(lista.data['results'][0]['causale'], f'BIGLIETTI {order.reference}')
        r = self.api.post(f'/api/bonifici/ordini/{order.public_id}/segna-pagato/')
        self.assertEqual((r.status_code, r.data['esito']), (200, 'issued'))
        order.refresh_from_db()
        self.assertEqual((order.status, order.tickets.count()), ('paid', 2))
        r = self.api.post(f'/api/bonifici/ordini/{order.public_id}/segna-pagato/')
        self.assertEqual(r.data['code'], 'ordine_non_pagabile')

    def test_solo_ordini_bonifico(self):
        res, _ = self.checkout(self.early, 1)
        self.api.force_authenticate(self.admin)
        r = self.api.post(f'/api/bonifici/ordini/{res.data["order"]["id"]}/segna-pagato/')
        self.assertEqual(r.data['code'], 'non_bonifico')

    def test_permesso(self):
        order, _ = self.ordine_bonifico()
        self.api.force_authenticate(self.buyer)
        self.assertEqual(self.api.post(f'/api/bonifici/ordini/{order.public_id}/segna-pagato/').status_code, 403)
        self.assertEqual(self.api.get('/api/bonifici/stato/').status_code, 403)

    @override_settings(**CALLBACK)
    def test_abbina_a_mano_e_ignora(self):
        order, _ = self.ordine_bonifico()
        self.push([self.tx(order, causale='biglietti festa', ext='m1'),
                   {'external_id': 'm2', 'amount_cents': 900, 'causale': 'altro', 'currency': 'EUR'}])
        m1, m2 = Movimento.objects.get(external_id='m1'), Movimento.objects.get(external_id='m2')
        self.api.force_authenticate(self.admin)
        r = self.api.post(f'/api/bonifici/movimenti/{m2.pk}/abbina/', {'ordine': order.reference}, format='json')
        self.assertEqual(r.data['code'], 'importo_insufficiente')
        r = self.api.post(f'/api/bonifici/movimenti/{m1.pk}/abbina/', {'ordine': order.reference.lower()}, format='json')
        self.assertEqual((r.status_code, r.data['esito']), (200, 'abbinato'))
        order.refresh_from_db()
        self.assertEqual(order.status, 'paid')
        r = self.api.post(f'/api/bonifici/movimenti/{m2.pk}/ignora/')
        self.assertEqual(r.data['esito'], 'ignorato')

    def test_impostazioni(self):
        self.api.force_authenticate(self.admin)
        r = self.api.put('/api/bonifici/impostazioni/', {'iban': 'non valido'}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.api.put('/api/bonifici/impostazioni/', {'iban': 'it60 x054 2811 1010 0000 0123 456', 'giorni_per_pagare': 5},
                         format='json')
        self.assertEqual((r.status_code, r.data['iban'], r.data['giorni_per_pagare']), (200, 'IT60X0542811101000000123456', 5))
        r = self.api.put('/api/bonifici/impostazioni/', {'attivo': True, 'intestatario': ' '}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_stato_senza_addon(self):
        self.api.force_authenticate(self.admin)
        with mock.patch('bonifici.elefix.requests.request') as req:
            r = self.api.get('/api/bonifici/stato/')
            c = self.api.post('/api/bonifici/collega/', {'aspsp_name': 'Banca'}, format='json')
        req.assert_not_called()
        self.assertEqual((r.data['addon_attivo'], r.data['connessione']), (False, None))
        self.assertEqual(c.data['code'], 'addon_non_attivo')

    def test_rimborso_di_un_bonifico_registrato(self):
        order, _ = self.ordine_bonifico()
        self.api.force_authenticate(self.admin)
        self.api.post(f'/api/bonifici/ordini/{order.public_id}/segna-pagato/')
        r = self.api.post(f'/api/biglietteria/organizer/orders/{order.public_id}/refund/', {}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        order.refresh_from_db()
        self.assertEqual(order.status, 'refunded')
        self.assertTrue(order.refunds.get().provider_refund_id.startswith('bonifico-manuale'))


@override_settings(**OB)
class BrokerTests(BonificiBase):
    def test_stato_collega_leggi(self):
        self.api.force_authenticate(self.admin)
        scade = (timezone.now() + timedelta(days=5)).isoformat()
        with mock.patch('bonifici.elefix.requests.request', return_value=risposta(200, {
                'connected': True, 'status': 'active', 'aspsp_name': 'Banca Test', 'consent_expires_at': scade})) as req:
            r = self.api.get('/api/bonifici/stato/')
        self.assertTrue(r.data['connessione']['da_rinnovare'])
        args, kwargs = req.call_args
        self.assertEqual((args[0], args[1]), ('GET', 'https://elefix.test/api/v1/banking/instances/bh/connect/'))
        self.assertEqual(kwargs['params'], {'environment': 'sandbox'})
        self.assertEqual(kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        with mock.patch('bonifici.elefix.requests.request',
                        return_value=risposta(200, {'authorization_url': 'https://banca.test/sca'})) as req:
            r = self.api.post('/api/bonifici/collega/', {'aspsp_name': 'Banca Test', 'aspsp_country': 'it'}, format='json')
        self.assertEqual(r.data['authorization_url'], 'https://banca.test/sca')
        self.assertEqual(req.call_args.kwargs['json'], {'environment': 'sandbox', 'aspsp_name': 'Banca Test', 'aspsp_country': 'IT'})
        with mock.patch('bonifici.elefix.requests.request', return_value=risposta(403, {'code': 'addon_required'})):
            r = self.api.post('/api/bonifici/leggi/')
        self.assertEqual((r.status_code, r.data['code']), (409, 'addon_non_attivo'))

    def test_ritorno_dalla_banca(self):
        r = self.client.get('/impostazioni/banca?connected=1')
        self.assertEqual((r.status_code, r['Location']), (302, '/gestione/?section=bonifici&connected=1'))
