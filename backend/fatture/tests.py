import hashlib
import hmac
import json
from unittest import mock

from django.test import TestCase, override_settings

from api.models import Role
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, base_settings, make_user

from .models import RichiestaFattura

AZIENDA = {
    'tipo': 'azienda', 'denominazione': 'Zucche  Srl', 'partita_iva': 'IT 01234567890', 'codice_destinatario': 'm5uxcr1',
    'indirizzo': 'Via Roma 1', 'cap': '10100', 'comune': 'Torino', 'provincia': 'to',
}
PRIVATO = {
    'tipo': 'privato', 'denominazione': 'Mario Rossi', 'codice_fiscale': 'rssmra80a01l219x',
    'indirizzo': 'Via Po 2', 'cap': '10123', 'comune': 'Torino', 'provincia': 'TO',
}
SDI = dict(INVOICING_ENABLED='1', INVOICING_BASE_URL='https://elefix.test', ELEFIX_BASE_URL='https://elefix.test',
           ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN, ELEFIX_INSTANCE_SLUG='bh', FATTURE_ALIQUOTA_IVA='22')


def risposta(status, body):
    r = mock.Mock(status_code=status, text=json.dumps(body))
    r.json.return_value = body
    return r


@base_settings
class FattureBase(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        self.admin = make_user('admin')
        self.admin.roles.add(Role.objects.get(name='Super Admin'))

    def as_buyer(self):
        self.api.force_authenticate(self.buyer)

    def as_admin(self):
        self.api.force_authenticate(self.admin)

    def paid_order(self, qty=2):
        return self.buy(self.early, qty)

    def richiesta(self, order, dati=AZIENDA):
        self.as_buyer()
        r = self.api.put(f'/api/fatture/ordini/{order.public_id}/', dati, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        return RichiestaFattura.objects.get(order=order)


class RichiestaClienteTests(FattureBase):
    def test_azienda_normalizzata(self):
        r = self.richiesta(self.paid_order())
        self.assertEqual((r.partita_iva, r.codice_destinatario, r.provincia, r.denominazione),
                         ('01234567890', 'M5UXCR1', 'TO', 'Zucche Srl'))
        self.assertEqual(r.stato, RichiestaFattura.STATO_RICHIESTA)

    def test_privato_serve_codice_fiscale(self):
        order = self.paid_order()
        self.as_buyer()
        r = self.api.put(f'/api/fatture/ordini/{order.public_id}/', {**PRIVATO, 'codice_fiscale': 'abc'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('codice_fiscale', r.data)

    def test_azienda_serve_sdi_o_pec(self):
        order = self.paid_order()
        self.as_buyer()
        r = self.api.put(f'/api/fatture/ordini/{order.public_id}/', {**AZIENDA, 'codice_destinatario': ''}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.api.put(f'/api/fatture/ordini/{order.public_id}/', {**AZIENDA, 'codice_destinatario': '', 'pec': 'z@pec.it'},
                         format='json')
        self.assertEqual(r.status_code, 200)

    def test_solo_il_proprio_ordine(self):
        order = self.paid_order()
        self.api.force_authenticate(make_user('altro'))
        r = self.api.put(f'/api/fatture/ordini/{order.public_id}/', AZIENDA, format='json')
        self.assertEqual(r.status_code, 404)

    def test_get_senza_richiesta_404(self):
        order = self.paid_order()
        self.as_buyer()
        r = self.api.get(f'/api/fatture/ordini/{order.public_id}/')
        self.assertEqual((r.status_code, r.data['fatturabile']), (404, True))

    def test_al_checkout(self):
        res, _ = self.checkout(self.early, 1, fattura=PRIVATO)
        self.assertEqual(res.status_code, 201, res.data)
        r = RichiestaFattura.objects.get(order__public_id=res.data['order']['id'])
        self.assertEqual(r.codice_fiscale, 'RSSMRA80A01L219X')

    def test_checkout_con_dati_sbagliati_non_riserva(self):
        res, create = self.checkout(self.early, 1, fattura={**AZIENDA, 'partita_iva': '12'})
        self.assertEqual((res.status_code, res.data['code']), (400, 'fattura_non_valida'))
        self.assertIn('partita_iva', res.data['fattura'])
        create.assert_not_called()

    def test_cortesia_pdf(self):
        order = self.paid_order()
        self.richiesta(order)
        r = self.api.get(f'/api/fatture/ordini/{order.public_id}/cortesia/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r['Content-Type'], 'application/pdf')
        self.assertTrue(r.content.startswith(b'%PDF'))

    def test_dopo_emissione_non_si_modifica(self):
        order = self.paid_order()
        r = self.richiesta(order)
        r.stato = RichiestaFattura.STATO_EMESSA_FUORI
        r.save()
        res = self.api.put(f'/api/fatture/ordini/{order.public_id}/', PRIVATO, format='json')
        self.assertEqual((res.status_code, res.data['code']), (409, 'gia_emessa'))


class StaffFallbackTests(FattureBase):
    """Senza add-on: la richiesta resta allo staff, che emette fuori e la segna."""

    def test_permesso(self):
        self.as_buyer()
        self.assertEqual(self.api.get('/api/fatture/richieste/').status_code, 403)

    def test_emetti_senza_addon_409(self):
        r = self.richiesta(self.paid_order())
        self.as_admin()
        with mock.patch('fatture.elefix.requests.request') as req:
            res = self.api.post(f'/api/fatture/richieste/{r.pk}/emetti/')
        self.assertEqual((res.status_code, res.data['code']), (409, 'addon_non_attivo'))
        req.assert_not_called()

    def test_segna_emessa_e_nota_credito_manuale(self):
        order = self.paid_order()
        r = self.richiesta(order)
        self.as_admin()
        lista = self.api.get('/api/fatture/richieste/', {'stato': 'richiesta'})
        self.assertEqual(lista.data['count'], 1)
        self.assertFalse(lista.data['addon']['attivo'])
        res = self.api.post(f'/api/fatture/richieste/{r.pk}/segna-emessa/', {'numero': '12/2027'}, format='json')
        self.assertEqual((res.status_code, res.data['stato'], res.data['numero']), (200, 'emessa_fuori', '12/2027'))
        self.assertFalse(res.data['serve_nota_credito'])
        order.refunded_cents = 1500
        order.save()
        self.assertEqual(self.api.get('/api/fatture/richieste/', {'nota_credito': '1'}).data['count'], 1)
        res = self.api.post(f'/api/fatture/richieste/{r.pk}/nota-credito/')
        self.assertEqual(res.data['code'], 'fattura_fuori')
        res = self.api.post(f'/api/fatture/richieste/{r.pk}/segna-nota-credito/', {'numero': 'NC1'}, format='json')
        self.assertEqual(res.data['nota_credito_stato'], 'emessa_fuori')


@override_settings(**SDI)
class EmissioneSdiTests(FattureBase):
    def test_emette_tramite_broker(self):
        order = self.paid_order(2)
        r = self.richiesta(order)
        self.as_admin()
        chiamate = []

        def fake(method, url, json=None, timeout=None, headers=None):
            chiamate.append((method, url, json, headers))
            if url.endswith('/invoices/'):
                return risposta(201, {'id': 'inv_1', 'status': 'draft'})
            return risposta(200, {'id': 'inv_1', 'status': 'submitted', 'number': '2027/1'})

        with mock.patch('fatture.elefix.requests.request', side_effect=fake):
            res = self.api.post(f'/api/fatture/richieste/{r.pk}/emetti/')
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual((res.data['stato'], res.data['numero'], res.data['elefix_invoice_id']), ('inviata', '2027/1', 'inv_1'))
        metodo, url, body, headers = chiamate[0]
        self.assertEqual(url, 'https://elefix.test/api/v1/invoicing/instances/bh/invoices/')
        self.assertEqual(headers, {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertEqual((body['external_ref_kind'], body['external_ref_id']), ('order', str(order.public_id)))
        self.assertEqual(body['customer']['vat_number'], '01234567890')
        riga = body['lines'][0]
        # 15,00 IVA inclusa al 22%: imponibile 12,30
        self.assertEqual((riga['quantity'], riga['unit_gross_cents'], riga['unit_price_cents'], riga['vat_rate']),
                         (2, 1500, 1230, '22.00'))
        self.assertTrue(chiamate[1][1].endswith('/invoices/inv_1/submit/'))

    def test_addon_required_e_rete(self):
        r = self.richiesta(self.paid_order())
        self.as_admin()
        with mock.patch('fatture.elefix.requests.request', return_value=risposta(403, {'code': 'addon_required'})):
            res = self.api.post(f'/api/fatture/richieste/{r.pk}/emetti/')
        self.assertEqual(res.data['code'], 'addon_non_attivo')
        import requests
        with mock.patch('fatture.elefix.requests.request', side_effect=requests.ConnectionError('giù')):
            res = self.api.post(f'/api/fatture/richieste/{r.pk}/emetti/')
        self.assertEqual((res.status_code, res.data['code']), (502, 'non_disponibile'))
        r.refresh_from_db()
        self.assertEqual(r.stato, 'richiesta')

    def test_ordine_non_pagato(self):
        res, _ = self.checkout(self.early, 1, fattura=PRIVATO)
        r = RichiestaFattura.objects.get()
        self.as_admin()
        res = self.api.post(f'/api/fatture/richieste/{r.pk}/emetti/')
        self.assertEqual(res.data['code'], 'ordine_non_pagato')

    def _evento(self, body, token=ELEFIX_TOKEN, firma=True):
        raw = json.dumps(body).encode()
        headers = {'HTTP_X_ELEFIX_AUTH_TOKEN': token}
        if firma:
            headers['HTTP_X_ELEFIX_SIGNATURE'] = 'sha256=' + hmac.new(token.encode(), raw, hashlib.sha256).hexdigest()
        return self.client.post('/api/v1/invoicing/event/', raw, content_type='application/json', **headers)

    def test_notifiche_sdi(self):
        r = self.richiesta(self.paid_order())
        r.elefix_invoice_id, r.stato = 'inv_9', RichiestaFattura.STATO_INVIATA
        r.save()
        self.assertEqual(self._evento({'invoice_id': 'inv_9', 'event': 'x'}, token='sbagliato').status_code, 403)
        res = self._evento({'invoice_id': 'inv_9', 'event': 'rejected', 'notice_type': 'NS',
                            'payload': {'reason': 'CF errato'}})
        self.assertEqual(res.status_code, 200)
        r.refresh_from_db()
        self.assertEqual(r.stato, 'scartata')
        self.assertIn('CF errato', r.ultimo_errore)
        # Il cliente corregge: si riemette
        self.as_buyer()
        self.api.put(f'/api/fatture/ordini/{r.order.public_id}/', PRIVATO, format='json')
        r.refresh_from_db()
        self.assertEqual(r.stato, 'richiesta')
        r.stato = RichiestaFattura.STATO_INVIATA
        r.save()
        self._evento({'invoice_id': 'inv_9', 'event': 'delivered', 'notice_type': 'RC'}, firma=False)
        r.refresh_from_db()
        self.assertEqual(r.stato, 'consegnata')
        self.assertEqual(len(r.notifiche), 2)
        self.assertEqual(self._evento({'invoice_id': 'sconosciuta', 'event': 'delivered'}).json()['ignored'], True)

    def test_nota_credito_sdi(self):
        order = self.paid_order()
        r = self.richiesta(order)
        r.elefix_invoice_id, r.stato = 'inv_5', RichiestaFattura.STATO_CONSEGNATA
        r.save()
        order.refunded_cents = 1500
        order.save()
        self.as_admin()
        with mock.patch('fatture.elefix.requests.request', return_value=risposta(201, {'id': 'nc_1'})) as req:
            res = self.api.post(f'/api/fatture/richieste/{r.pk}/nota-credito/')
        self.assertEqual((res.data['nota_credito_stato'], res.data['serve_nota_credito']), ('inviata', False))
        self.assertTrue(req.call_args.args[1].endswith('/invoices/inv_5/credit-note/'))
        self.assertEqual(req.call_args.kwargs['json']['amount_cents'], 1500)
        self._evento({'invoice_id': 'nc_1', 'event': 'delivered', 'notice_type': 'RC'})
        r.refresh_from_db()
        self.assertEqual((r.nota_credito_stato, r.stato), ('consegnata', 'consegnata'))

    def test_pdf_redirect(self):
        r = self.richiesta(self.paid_order())
        r.elefix_invoice_id, r.stato = 'inv_7', RichiestaFattura.STATO_CONSEGNATA
        r.save()
        self.as_buyer()
        with mock.patch('fatture.elefix.requests.request', return_value=risposta(200, {'url': 'https://s3.test/f.pdf'})):
            res = self.api.get(f'/api/fatture/ordini/{r.order.public_id}/pdf/')
        self.assertEqual((res.status_code, res.data['url']), (200, 'https://s3.test/f.pdf'))
