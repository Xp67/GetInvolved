from unittest import mock

import requests
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import Role, User

SESSION = '0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10'
ATTIVO = dict(
    GOOGLE_MAPS_ENABLED='1', GOOGLE_MAPS_STATUS='active', ELEFIX_INSTANCE_AUTH_TOKEN='tok-istanza',
    GOOGLE_MAPS_AUTOCOMPLETE_URL='https://elefix.test/api/v1/maps/instances/bh/autocomplete/',
    GOOGLE_MAPS_PLACE_URL='https://elefix.test/api/v1/maps/instances/bh/place/',
    LUOGHI_RATE='120/min',
)


def risposta(status, body):
    r = mock.Mock(status_code=status)
    r.json.return_value = body
    return r


class LuoghiBase(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user(username='admin', email='a@example.test', password='x')
        self.admin.roles.add(Role.objects.get(name='Super Admin'))
        self.client = APIClient()
        self.client.force_authenticate(self.admin)


@override_settings(**ATTIVO)
class SuggerimentiTests(LuoghiBase):
    def test_proxy_con_token_e_session(self):
        body = {'suggestions': [{'place_id': 'ChIJ1', 'description': 'Via Roma 1, Milano, Italia',
                                 'main_text': 'Via Roma 1', 'secondary_text': 'Milano, Italia'}],
                'session': SESSION}
        with mock.patch('luoghi.elefix.requests.get', return_value=risposta(200, body)) as get:
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': '  via  rom ', 'session': SESSION})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['suggerimenti'][0]['place_id'], 'ChIJ1')
        self.assertEqual(r.json()['suggerimenti'][0]['main_text'], 'Via Roma 1')
        args, kwargs = get.call_args
        self.assertEqual(args[0], ATTIVO['GOOGLE_MAPS_AUTOCOMPLETE_URL'])
        self.assertEqual(kwargs['params']['q'], 'via rom')
        self.assertEqual(kwargs['params']['session'], SESSION)
        self.assertEqual(kwargs['headers'], {'X-Elefix-Auth-Token': 'tok-istanza'})
        self.assertLessEqual(kwargs['timeout'], 5)

    def test_testo_corto_non_chiama_elefix(self):
        with mock.patch('luoghi.elefix.requests.get') as get:
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'vi', 'session': SESSION})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['suggerimenti'], [])
        get.assert_not_called()

    def test_session_obbligatoria(self):
        with mock.patch('luoghi.elefix.requests.get') as get:
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'via roma'})
        self.assertEqual(r.status_code, 400)
        get.assert_not_called()

    def test_addon_non_attivo_su_elefix(self):
        with mock.patch('luoghi.elefix.requests.get',
                        return_value=risposta(403, {'code': 'addon_required'})) as get:
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'via roma', 'session': SESSION})
            self.assertEqual(r.status_code, 503)
            self.assertEqual(r.json()['code'], 'non_attivo')
            # per qualche minuto non si richiama ELEFIX e lo stato dice spento
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'via romo', 'session': SESSION})
            self.assertEqual(r.status_code, 503)
            self.assertEqual(get.call_count, 1)
        self.assertFalse(self.client.get('/api/luoghi/stato/').json()['attivo'])

    def test_errori_di_elefix(self):
        casi = [
            (risposta(503, {'code': 'config_error'}), 503, 'non_attivo'),
            (risposta(429, {'code': 'global_quota_exhausted', 'window': 'daily'}), 429, 'quota_esaurita'),
            (risposta(502, {'code': 'places_error'}), 502, 'non_disponibile'),
            (risposta(401, {'detail': 'token'}), 502, 'non_disponibile'),
        ]
        for i, (resp, status, code) in enumerate(casi):
            with mock.patch('luoghi.elefix.requests.get', return_value=resp):
                r = self.client.get('/api/luoghi/suggerimenti/', {'q': f'via roma {i}', 'session': SESSION})
            self.assertEqual((r.status_code, r.json()['code']), (status, code))

    def test_elefix_non_raggiungibile(self):
        with mock.patch('luoghi.elefix.requests.get', side_effect=requests.Timeout('lento')):
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'via roma', 'session': SESSION})
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json()['code'], 'non_disponibile')

    @override_settings(LUOGHI_RATE='2/min')
    def test_limite_per_utente(self):
        with mock.patch('luoghi.elefix.requests.get', return_value=risposta(200, {'suggestions': []})):
            codici = [self.client.get('/api/luoghi/suggerimenti/', {'q': 'via roma', 'session': SESSION}).status_code
                      for _ in range(3)]
        self.assertEqual(codici, [200, 200, 429])


@override_settings(**ATTIVO)
class DettaglioTests(LuoghiBase):
    def test_dettaglio_strutturato(self):
        body = {'place_id': 'ChIJ1', 'formatted_address': 'Via Roma 1, 20100 Milano MI, Italia',
                'route': 'Via Roma', 'street_number': '1', 'postal_code': '20100', 'locality': 'Milano',
                'province': 'MI', 'region': 'Lombardia', 'country': 'Italia', 'country_code': 'IT',
                'lat': 45.46, 'lng': 9.19, 'extra': 'ignorato'}
        with mock.patch('luoghi.elefix.requests.get', return_value=risposta(200, body)) as get:
            r = self.client.get('/api/luoghi/dettaglio/', {'place_id': 'ChIJ1', 'session': SESSION})
        self.assertEqual(r.status_code, 200)
        dati = r.json()
        self.assertEqual(dati['lat'], 45.46)
        self.assertEqual(dati['country_code'], 'IT')
        self.assertNotIn('extra', dati)
        args, kwargs = get.call_args
        self.assertEqual(args[0], ATTIVO['GOOGLE_MAPS_PLACE_URL'])
        self.assertEqual(kwargs['params']['place_id'], 'ChIJ1')
        self.assertEqual(kwargs['params']['session'], SESSION)

    def test_place_id_obbligatorio(self):
        with mock.patch('luoghi.elefix.requests.get') as get:
            r = self.client.get('/api/luoghi/dettaglio/', {'session': SESSION})
        self.assertEqual(r.status_code, 400)
        get.assert_not_called()


class StatoEPermessiTests(LuoghiBase):
    @override_settings(GOOGLE_MAPS_ENABLED='0', GOOGLE_MAPS_AUTOCOMPLETE_URL='', GOOGLE_MAPS_PLACE_URL='')
    def test_non_configurato(self):
        r = self.client.get('/api/luoghi/stato/')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()['attivo'])
        with mock.patch('luoghi.elefix.requests.get') as get:
            r = self.client.get('/api/luoghi/suggerimenti/', {'q': 'via roma', 'session': SESSION})
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()['code'], 'non_attivo')
        get.assert_not_called()

    @override_settings(**ATTIVO)
    def test_attivo(self):
        r = self.client.get('/api/luoghi/stato/')
        self.assertEqual(r.json(), {'attivo': True, 'stato': 'active'})

    @override_settings(**ATTIVO)
    def test_solo_staff(self):
        cliente = User.objects.create_user(username='cliente', email='c@example.test', password='x')
        client = APIClient()
        client.force_authenticate(cliente)
        with mock.patch('luoghi.elefix.requests.get') as get:
            self.assertEqual(client.get('/api/luoghi/stato/').status_code, 403)
            r = client.get('/api/luoghi/suggerimenti/', {'q': 'via roma', 'session': SESSION})
        self.assertEqual(r.status_code, 403)
        get.assert_not_called()
        self.assertEqual(APIClient().get('/api/luoghi/stato/').status_code, 401)
