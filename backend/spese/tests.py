from unittest import mock

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from api.models import Role
from biglietteria.tests.helpers import ELEFIX_TOKEN, TicketingFixture, base_settings, make_user

from .models import Spesa

AI = dict(ELEFIX_AI_ENABLED='1', ELEFIX_AI_STATUS='active', ELEFIX_INSTANCE_AUTH_TOKEN=ELEFIX_TOKEN,
          ELEFIX_AI_SCONTRINO_URL='https://elefix.test/api/v1/ai/instances/bh/scontrino/',
          SPESE_AI_RATE_MINUTO='3/min', SPESE_AI_RATE_GIORNO='30/day')
JPEG = b'\xff\xd8\xff\xe0' + b'scontrino' * 10


def foto(contenuto=JPEG):
    return SimpleUploadedFile('scontrino.jpg', contenuto, content_type='image/jpeg')


def risposta(status, body):
    r = mock.Mock(status_code=status, content=b'x')
    r.json.return_value = body
    return r


@base_settings
class SpeseBase(TicketingFixture, TestCase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.admin = make_user('admin')
        self.admin.roles.add(Role.objects.get(name='Super Admin'))
        self.api.force_authenticate(self.admin)

    def nuova(self, **extra):
        dati = {'evento': self.event.id, 'descrizione': 'Zucche', 'categoria': 'allestimento', 'importo_cents': 2340, **extra}
        r = self.api.post('/api/spese/', dati, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        return r.data


class ManualeTests(SpeseBase):
    """Senza add-on: la stessa pagina, importo scritto a mano."""

    def test_stato_e_analisi_spenta(self):
        self.assertFalse(self.api.get('/api/spese/stato/').data['ai_attiva'])
        with mock.patch('spese.elefix.requests.post') as post:
            r = self.api.post('/api/spese/analizza/', {'foto': foto()}, format='multipart')
        self.assertEqual((r.status_code, r.data['code']), (409, 'ai_non_attiva'))
        post.assert_not_called()

    def test_crea_con_foto_e_riepilogo(self):
        s = self.nuova(foto=foto())
        self.assertEqual((s['ha_foto'], s['letta_da_ai'], s['importo_proposto_cents']), (True, False, None))
        self.assertEqual(self.api.get(f'/api/spese/{s["id"]}/foto/').content, JPEG)
        self.nuova(descrizione='DJ', categoria='musica', importo_cents=10000)
        self.buy(self.early, 2)  # 30,00 di incassi
        self.api.force_authenticate(self.admin)
        r = self.api.get('/api/spese/riepilogo/', {'evento': self.event.id})
        self.assertEqual((r.data['spese_cents'], r.data['incassi_netti_cents'], r.data['margine_cents']), (12340, 3000, -9340))
        self.assertEqual(r.data['per_categoria'][0]['categoria'], 'musica')
        self.assertEqual(len(self.api.get('/api/spese/', {'evento': self.event.id}).data['spese']), 2)

    def test_validazione(self):
        r = self.api.post('/api/spese/', {'evento': self.event.id, 'descrizione': 'X', 'importo_cents': 0}, format='multipart')
        self.assertEqual(r.status_code, 400)
        r = self.api.post('/api/spese/', {'evento': self.event.id, 'descrizione': 'X', 'importo_cents': 100,
                                          'foto': foto(b'<html>')}, format='multipart')
        self.assertEqual(r.status_code, 400)

    def test_modifica_e_cancella(self):
        s = self.nuova()
        r = self.api.patch(f'/api/spese/{s["id"]}/', {'importo_cents': 2500}, format='json')
        self.assertEqual(r.data['importo_cents'], 2500)
        self.assertEqual(self.api.delete(f'/api/spese/{s["id"]}/').status_code, 204)
        self.assertFalse(Spesa.objects.exists())

    def test_permesso(self):
        self.api.force_authenticate(self.buyer)
        self.assertEqual(self.api.get('/api/spese/', {'evento': self.event.id}).status_code, 403)


@override_settings(**AI)
class AiTests(SpeseBase):
    def test_proposta_e_salvataggio(self):
        with mock.patch('spese.elefix.requests.post', return_value=risposta(200, {
                'ok': True, 'importo': '23.40', 'valuta': 'EUR', 'esercente': 'Ferramenta', 'data': '2027-10-20',
                'confidence': 0.94, 'model': 'claude-haiku-4-5'})) as post:
            r = self.api.post('/api/spese/analizza/', {'foto': foto()}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['importo_cents'], r.data['esercente']), (2340, 'Ferramenta'))
        self.assertEqual(post.call_args.args[0], AI['ELEFIX_AI_SCONTRINO_URL'])
        self.assertEqual(post.call_args.kwargs['headers'], {'X-Elefix-Auth-Token': ELEFIX_TOKEN})
        self.assertIn('foto', post.call_args.kwargs['files'])
        # Lo staff corregge l'importo: si salva il suo, la proposta resta accanto
        s = self.nuova(importo_cents=2400, foto=foto(), proposta=r.data['proposta'])
        self.assertEqual((s['importo_cents'], s['importo_proposto_cents'], s['letta_da_ai']), (2400, 2340, True))
        # Proposta con un'altra foto: non registrata
        s = self.nuova(foto=foto(JPEG + b'altro'), proposta=r.data['proposta'])
        self.assertFalse(s['letta_da_ai'])

    def test_errori_tornano_al_manuale(self):
        for status, body, code in ((422, {'code': 'non_leggibile'}, 'non_leggibile'),
                                   (403, {'code': 'addon_required'}, 'ai_non_attiva'),
                                   (429, {'code': 'rate_limited'}, 'troppe_analisi'),
                                   (502, {'code': 'provider_error'}, 'non_disponibile')):
            with mock.patch('spese.elefix.requests.post', return_value=risposta(status, body)):
                r = self.api.post('/api/spese/analizza/', {'foto': foto()}, format='multipart')
            self.assertEqual(r.data['code'], code)
            self.assertIn('a mano', r.data['detail'])
            cache.clear()

    def test_limite_per_utente(self):
        with mock.patch('spese.elefix.requests.post', return_value=risposta(422, {'code': 'non_leggibile'})):
            codici = [self.api.post('/api/spese/analizza/', {'foto': foto()}, format='multipart').status_code for _ in range(4)]
        self.assertEqual(codici, [422, 422, 422, 429])
