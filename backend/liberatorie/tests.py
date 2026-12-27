import base64
import hashlib
import hmac
import json
from datetime import date
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from api.models import Role
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, base_settings, make_user

from . import elefix, testi
from .models import ImpostazioniLiberatorie, Liberatoria

SES = dict(SIGNATURE_ENABLED='1', SIGNATURE_ENVIRONMENT='sandbox', ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN,
           SIGNATURE_CREATE_URL='https://elefix.test/api/v1/signature/instances/bh/requests/')
FIRMATARIO = {'nome': 'Anna', 'cognome': 'Bianchi', 'email': 'anna@example.test', 'telefono': '+39 (347) 123-4567'}
PDF_FIRMATO = b'%PDF-1.4 firmato'


def risposta(status, body=None, content=b''):
    r = mock.Mock(status_code=status, content=content)
    r.json.return_value = body or {}
    return r


@base_settings
class LiberatorieBase(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        self.admin = make_user('admin')
        self.admin.roles.add(Role.objects.get(name='Super Admin'))
        ImpostazioniLiberatorie.objects.create(evento=self.event, foto_video_attiva=True, minori_ammessi=True)
        self.order = self.buy(self.early, 1)
        self.ticket = self.order.tickets.get()

    def prepara(self, tipo='foto_video', dati=FIRMATARIO, user=None):
        self.api.force_authenticate(user or self.buyer)
        return self.api.post(f'/api/liberatorie/biglietti/{self.ticket.ticket_code}/{tipo}/', dati, format='json')


class ManualeTests(LiberatorieBase):
    """Senza add-on: PDF → firma a mano → copia caricata → verifica dello staff."""

    def test_elenco_per_il_biglietto(self):
        self.api.force_authenticate(self.buyer)
        r = self.api.get(f'/api/liberatorie/biglietti/{self.ticket.ticket_code}/')
        self.assertEqual([x['tipo'] for x in r.data['richieste']], ['foto_video', 'minori'])
        self.assertFalse(r.data['firma_online'])
        self.api.force_authenticate(make_user('estraneo'))
        self.assertEqual(self.api.get(f'/api/liberatorie/biglietti/{self.ticket.ticket_code}/').status_code, 404)

    def test_giro_completo(self):
        r = self.prepara()
        self.assertEqual(r.status_code, 201, r.data)
        lib = r.data['liberatoria']
        self.assertEqual((lib['stato'], lib['metodo'], r.data['avviso']), ('da_firmare', 'manuale', ''))
        doc = self.api.get(f'/api/liberatorie/{lib["id"]}/documento/')
        self.assertTrue(doc.content.startswith(b'%PDF'))
        self.assertIn(testi.AVVISO_BOZZA, Liberatoria.objects.get().testo)
        falso = SimpleUploadedFile('firmata.pdf', b'non un pdf', content_type='application/pdf')
        r = self.api.post(f'/api/liberatorie/{lib["id"]}/carica/', {'file': falso}, format='multipart')
        self.assertEqual(r.data['code'], 'formato_non_valido')
        foto = SimpleUploadedFile('firmata.jpg', b'\xff\xd8\xff\xe0 foto', content_type='image/jpeg')
        r = self.api.post(f'/api/liberatorie/{lib["id"]}/carica/', {'file': foto}, format='multipart')
        self.assertEqual(r.data['stato'], 'caricata')
        # Il cliente non può approvarsi da solo
        self.assertEqual(self.api.post(f'/api/liberatorie/{lib["id"]}/verifica/', {'approva': True}).status_code, 403)
        self.api.force_authenticate(self.admin)
        elenco = self.api.get(f'/api/liberatorie/eventi/{self.event.id}/', {'filtro': 'da_verificare'})
        self.assertEqual(len(elenco.data['righe']), 1)
        self.assertEqual(elenco.data['conteggi']['foto_video']['da_verificare'], 1)
        r = self.api.post(f'/api/liberatorie/{lib["id"]}/verifica/', {'approva': True}, format='json')
        self.assertEqual(r.data['stato'], 'firmata')
        firmato = self.api.get(f'/api/liberatorie/{lib["id"]}/firmato/')
        self.assertEqual((firmato['Content-Type'], firmato.content), ('image/jpeg', b'\xff\xd8\xff\xe0 foto'))

    def test_minore(self):
        r = self.prepara('minori', {**FIRMATARIO, 'minore_nome': 'Luca Bianchi', 'minore_data_nascita': '1990-01-01'})
        self.assertIn('minore_data_nascita', r.data)
        r = self.prepara('minori', {**FIRMATARIO, 'minore_nome': 'Luca Bianchi',
                                    'minore_data_nascita': date(date.today().year - 16, 1, 1).isoformat()})
        self.assertEqual(r.status_code, 201, r.data)

    def test_tipo_non_previsto(self):
        ImpostazioniLiberatorie.objects.filter(evento=self.event).update(minori_ammessi=False)
        r = self.prepara('minori', {**FIRMATARIO, 'minore_nome': 'Luca', 'minore_data_nascita': '2015-01-01'})
        self.assertEqual(r.data['code'], 'non_richiesta')

    def test_impostazioni_staff(self):
        self.api.force_authenticate(self.buyer)
        self.assertEqual(self.api.get(f'/api/liberatorie/eventi/{self.event.id}/impostazioni/').status_code, 403)
        self.api.force_authenticate(self.admin)
        r = self.api.put(f'/api/liberatorie/eventi/{self.event.id}/impostazioni/', {'testo_foto_video': 'Testo nuovo'},
                         format='json')
        self.assertEqual((r.status_code, r.data['testo_foto_video'], r.data['addon']['firma_online']), (200, 'Testo nuovo', False))
        lib = self.prepara().data['liberatoria']
        self.assertEqual(Liberatoria.objects.get(public_id=lib['id']).testo, 'Testo nuovo')


@override_settings(**SES)
class FirmaOnlineTests(LiberatorieBase):
    def test_crea_richiesta_ses(self):
        with mock.patch('liberatorie.elefix.requests.post', return_value=risposta(201, {
                'request_id': 'req_1', 'status': 'sent', 'environment': 'sandbox', 'signer_url': 'https://firma.test/x'})) as post:
            r = self.prepara()
        lib = r.data['liberatoria']
        self.assertEqual((lib['stato'], lib['metodo'], lib['signer_url']), ('inviata', 'ses', 'https://firma.test/x'))
        body = post.call_args.kwargs['json']
        self.assertEqual(post.call_args.args[0], SES['SIGNATURE_CREATE_URL'])
        self.assertEqual(post.call_args.kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertEqual(body['signer'], {'name': 'ANNA', 'surname': 'BIANCHI', 'email': 'anna@example.test',
                                          'phone': '+393471234567'})
        self.assertEqual(body['order_ref'], f'LIB-{lib["id"]}')
        self.assertTrue(base64.b64decode(body['document_b64']).startswith(b'%PDF'))
        self.assertEqual(set(body['signatures'][0]), {'page', 'x', 'y'})

    def test_addon_spento_ripiega_sul_manuale(self):
        with mock.patch('liberatorie.elefix.requests.post', return_value=risposta(402, {'detail': 'addon'})):
            r = self.prepara()
        self.assertEqual(r.data['liberatoria']['stato'], 'da_firmare')
        self.assertIn('scarica il PDF', r.data['avviso'])

    def _callback(self, body, token=ELEFIX_TOKEN, bad=False):
        raw = json.dumps(body).encode()
        sig = hmac.new(token.encode(), raw, hashlib.sha256).hexdigest() if not bad else 'x'
        return self.client.post('/api/v1/core/signature/callback/', raw, content_type='application/json',
                                HTTP_X_ELEFIX_AUTH_TOKEN=token, HTTP_X_ELEFIX_SIGNATURE=f'sha256={sig}')

    def test_callback(self):
        with mock.patch('liberatorie.elefix.requests.post', return_value=risposta(201, {
                'request_id': 'req_2', 'signer_url': 'https://firma.test/y'})):
            lib = self.prepara().data['liberatoria']
        body = {'kind': 'signature_completed', 'request_id': 'req_2', 'order_ref': f'LIB-{lib["id"]}', 'status': 'signed',
                'signed_pdf_b64': base64.b64encode(PDF_FIRMATO).decode(), 'signed_at': '2027-10-01T10:00:00Z'}
        self.assertEqual(self._callback(body, bad=True).status_code, 403)
        self.assertEqual(self._callback(body).status_code, 200)
        obj = Liberatoria.objects.get()
        self.assertEqual((obj.stato, bytes(obj.documento_firmato)), ('firmata', PDF_FIRMATO))
        self.assertEqual(self._callback({**body, 'request_id': 'altro', 'order_ref': 'X'}).json()['ignored'], True)
        # Il firmato resta leggibile anche con l'add-on spento (§ regola del fallback, punto 3)
        with override_settings(SIGNATURE_ENABLED='0'):
            self.api.force_authenticate(self.buyer)
            self.assertEqual(self.api.get(f'/api/liberatorie/{lib["id"]}/firmato/').content, PDF_FIRMATO)

    def test_pull_se_la_callback_manca(self):
        with mock.patch('liberatorie.elefix.requests.post', return_value=risposta(201, {
                'request_id': 'req_3', 'signer_url': 'https://firma.test/z'})):
            lib = self.prepara().data['liberatoria']
        risposte = [risposta(200, {'status': 'signed', 'signed_at': '2027-10-01T10:00:00Z'}), risposta(200, content=PDF_FIRMATO)]
        with mock.patch('liberatorie.elefix.requests.get', side_effect=risposte) as get:
            r = self.api.post(f'/api/liberatorie/{lib["id"]}/aggiorna/')
        self.assertEqual(r.data['stato'], 'firmata')
        self.assertTrue(get.call_args_list[1].args[0].endswith('/requests/req_3/signed-document/'))


class TelefonoTests(TestCase):
    def test_normalizzazione(self):
        self.assertEqual(elefix.cellulare_e164('347-123-4567'), '+393471234567')
        self.assertEqual(elefix.cellulare_e164('+39 (347) 123 4567'), '+393471234567')
        self.assertEqual(elefix.cellulare_e164('0039 347 1234567'), '+393471234567')
        self.assertEqual(elefix.cellulare_e164('+39 0432 123456'), '')  # fisso
        self.assertEqual(elefix.cellulare_e164('011 1234567'), '')
        self.assertEqual(elefix.cellulare_e164('+44 7700 900123'), '+447700900123')
