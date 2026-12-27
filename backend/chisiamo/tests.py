"""Chi siamo: API pubblica (contratto, ordine, cache), API staff, permessi, upload."""
import datetime
import shutil
import tempfile

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import AppPermission, Role, User
from api.permission_registry import Perms

from .models import IMAGE_MAX_BYTES, Intro, Tappa

GIF = (
    b'GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,'
    b'\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;'
)
URL = '/api/chi-siamo/'


def make_user(name, *roles):
    user = User.objects.create_user(username=name, email=f'{name}@example.test', password='x')
    for role in roles:
        user.roles.add(Role.objects.get(name=role))
    return user


class ChiSiamoTestBase(TestCase):
    def setUp(self):
        cache.clear()
        self.media = tempfile.mkdtemp()
        self._media = override_settings(MEDIA_ROOT=self.media)
        self._media.enable()
        self.admin = make_user('admin', 'Super Admin')
        self.cliente = make_user('cliente')  # ruolo Base dalla registrazione

    def tearDown(self):
        self._media.disable()
        shutil.rmtree(self.media, ignore_errors=True)
        cache.clear()

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client


class PubblicaTests(ChiSiamoTestBase):
    def test_vuota_senza_login(self):
        r = APIClient().get(URL)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {'intro': {'titolo': '', 'testo': '', 'immagine': None}, 'tappe': []})
        self.assertIn('public', r['Cache-Control'])

    def test_contratto_ordine_e_solo_pubblicate(self):
        Intro.objects.create(titolo='Chi siamo', testo='Un gruppo di amici.')
        Tappa.objects.create(anno=2024, data=datetime.date(2024, 10, 31), titolo='Halloween 2024', luogo='Torino')
        Tappa.objects.create(anno=2022, titolo='Nasce il gruppo', tipo='brand')
        Tappa.objects.create(anno=2024, titolo='Nuovo logo', tipo='brand')  # senza data: prima delle datate
        Tappa.objects.create(anno=2023, titolo='Bozza', pubblicata=False)
        Tappa.objects.create(anno=2024, data=datetime.date(2024, 10, 31), titolo='After party', ordine=5)
        data = APIClient().get(URL).json()
        self.assertEqual(data['intro'], {'titolo': 'Chi siamo', 'testo': 'Un gruppo di amici.', 'immagine': None})
        self.assertEqual([t['titolo'] for t in data['tappe']],
                         ['Nasce il gruppo', 'Nuovo logo', 'Halloween 2024', 'After party'])
        prima = data['tappe'][2]
        self.assertEqual(set(prima), {'id', 'anno', 'data', 'titolo', 'testo', 'immagine', 'tipo', 'luogo'})
        self.assertEqual(prima['data'], '2024-10-31')
        self.assertEqual(prima['tipo'], 'evento')
        self.assertEqual(prima['luogo'], 'Torino')
        self.assertIsNone(data['tappe'][0]['data'])
        self.assertEqual(data['tappe'][0]['tipo'], 'brand')

    def test_immagini_con_url_assoluti(self):
        r = self.as_user(self.admin).post(URL + 'tappe/', {
            'anno': 2025, 'titolo': 'Con foto', 'immagine': SimpleUploadedFile('f.gif', GIF, content_type='image/gif'),
        }, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        tappa = APIClient().get(URL).json()['tappe'][0]
        self.assertTrue(tappa['immagine'].startswith('http://testserver/media/chisiamo/tappe/'), tappa['immagine'])

    def test_cache_invalidata_alle_modifiche(self):
        self.assertEqual(APIClient().get(URL).json()['tappe'], [])
        # in cache: una scrittura che non passa dai modelli non si vede
        Tappa.objects.bulk_create([Tappa(anno=2020, titolo='Fuori dai segnali')])
        self.assertEqual(APIClient().get(URL).json()['tappe'], [])
        # una modifica dal pannello svuota la cache
        r = self.as_user(self.admin).post(URL + 'tappe/', {'anno': 2021, 'titolo': 'Prima festa'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(len(APIClient().get(URL).json()['tappe']), 2)
        self.as_user(self.admin).patch(URL + 'intro/', {'titolo': 'Noi'}, format='json')
        self.assertEqual(APIClient().get(URL).json()['intro']['titolo'], 'Noi')
        self.as_user(self.admin).delete(URL + f'tappe/{r.json()["id"]}/')
        self.assertEqual(len(APIClient().get(URL).json()['tappe']), 1)


class PermessiTests(ChiSiamoTestBase):
    def test_permesso_al_super_admin_non_al_base(self):
        self.assertTrue(AppPermission.objects.filter(codename=Perms.SITE_ABOUT_MANAGE, category__name='Sito').exists())
        self.assertTrue(Role.objects.get(name='Super Admin').permissions.filter(codename=Perms.SITE_ABOUT_MANAGE).exists())
        self.assertFalse(Role.objects.get(name='Base').permissions.filter(codename=Perms.SITE_ABOUT_MANAGE).exists())

    def test_seed_ricrea_il_permesso(self):
        from chisiamo.apps import seed_about_permission
        AppPermission.objects.filter(codename=Perms.SITE_ABOUT_MANAGE).delete()
        seed_about_permission(sender=None)
        perm = AppPermission.objects.get(codename=Perms.SITE_ABOUT_MANAGE)
        self.assertTrue(Role.objects.get(name='Super Admin').permissions.filter(pk=perm.pk).exists())

    def test_base_e_anonimo_non_entrano(self):
        tappa = Tappa.objects.create(anno=2022, titolo='X')
        base = self.as_user(self.cliente)
        for method, path in (('get', 'intro/'), ('patch', 'intro/'), ('get', 'tappe/'), ('post', 'tappe/'),
                             ('patch', f'tappe/{tappa.pk}/'), ('delete', f'tappe/{tappa.pk}/')):
            self.assertEqual(getattr(base, method)(URL + path, {}, format='json').status_code, 403, (method, path))
            self.assertIn(getattr(APIClient(), method)(URL + path, {}, format='json').status_code, (401, 403))
        self.assertTrue(Tappa.objects.filter(pk=tappa.pk).exists())

    def test_ruolo_con_il_permesso(self):
        role = Role.objects.create(name='Redazione')
        role.permissions.add(AppPermission.objects.get(codename=Perms.SITE_ABOUT_MANAGE))
        redattore = make_user('redattore', 'Redazione')
        self.assertEqual(self.as_user(redattore).get(URL + 'tappe/').status_code, 200)


class StaffTests(ChiSiamoTestBase):
    def test_crud_tappa(self):
        api = self.as_user(self.admin)
        r = api.post(URL + 'tappe/', {'anno': 2023, 'data': '2023-10-31', 'titolo': 'Halloween', 'tipo': 'evento',
                                      'luogo': 'Bus', 'pubblicata': False}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        pk = r.json()['id']
        self.assertEqual(api.get(URL + 'tappe/').json()[0]['pubblicata'], False)  # lo staff vede anche le nascoste
        r = api.patch(URL + f'tappe/{pk}/', {'pubblicata': True, 'titolo': 'Halloween 2023'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(APIClient().get(URL).json()['tappe'][0]['titolo'], 'Halloween 2023')
        self.assertEqual(api.delete(URL + f'tappe/{pk}/').status_code, 204)
        self.assertFalse(Tappa.objects.exists())

    def test_anno_dalla_data_e_coerenza(self):
        api = self.as_user(self.admin)
        r = api.post(URL + 'tappe/', {'data': '2021-06-01', 'titolo': 'Solo data'}, format='json')
        self.assertEqual(r.json()['anno'], 2021)
        r = api.post(URL + 'tappe/', {'titolo': 'Niente'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('anno', r.json())
        r = api.post(URL + 'tappe/', {'anno': 2020, 'data': '2021-06-01', 'titolo': 'Incoerente'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('data', r.json())
        r = api.post(URL + 'tappe/', {'anno': 2020, 'titolo': 'Tipo', 'tipo': 'festa'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_intro_e_upload_immagine(self):
        api = self.as_user(self.admin)
        r = api.patch(URL + 'intro/', {
            'titolo': 'Chi siamo', 'testo': 'Storia', 'immagine': SimpleUploadedFile('i.gif', GIF, content_type='image/gif'),
        }, format='multipart')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertIn('/media/chisiamo/intro/', r.json()['immagine'])
        self.assertTrue(APIClient().get(URL).json()['intro']['immagine'].startswith('http://testserver/'))
        r = api.patch(URL + 'intro/', {'remove_immagine': 'true'}, format='multipart')
        self.assertIsNone(r.json()['immagine'])
        self.assertEqual(Intro.objects.count(), 1)

    def test_upload_rifiutati(self):
        api = self.as_user(self.admin)
        r = api.post(URL + 'tappe/', {'anno': 2022, 'titolo': 'X',
                                      'immagine': SimpleUploadedFile('x.gif', b'non sono una gif', content_type='image/gif')},
                     format='multipart')
        self.assertEqual(r.status_code, 400)
        self.assertIn('immagine', r.json())
        grande = GIF + b'\x00' * (IMAGE_MAX_BYTES + 1)
        r = api.post(URL + 'tappe/', {'anno': 2022, 'titolo': 'X',
                                      'immagine': SimpleUploadedFile('g.gif', grande, content_type='image/gif')},
                     format='multipart')
        self.assertEqual(r.status_code, 400)
        self.assertIn('5 MB', str(r.json()))
        r = api.post(URL + 'tappe/', {'anno': 2022, 'titolo': 'X',
                                      'immagine': SimpleUploadedFile('x.bmp', GIF, content_type='image/bmp')},
                     format='multipart')
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Tappa.objects.exists())
