"""Vetrina del sito: evento in vetrina, allestimento, anteprima e meta della home."""
import datetime
import shutil
import tempfile
from pathlib import Path

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import AppPermission, Event, Role, User
from api.permission_registry import Perms
from backend.tests_elefix import SpaTestBase

from .models import EventTheme, SiteSettings
from .services import contrast_color

# GIF 1x1 valida per i campi immagine
GIF = (
    b'GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,'
    b'\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;'
)


def make_user(name, *roles):
    user = User.objects.create_user(username=name, email=f'{name}@example.test', password='x')
    for role in roles:
        user.roles.add(Role.objects.get(name=role))
    return user


def make_event(organizer, **kwargs):
    defaults = dict(
        title='Halloween 2027', description='La notte più paurosa.', location='Torino',
        date=datetime.date(2027, 10, 31), status='PUBLISHED', organizer=organizer,
    )
    defaults.update(kwargs)
    return Event.objects.create(**defaults)


class VetrinaTestBase(TestCase):
    def setUp(self):
        cache.clear()
        self.media = tempfile.mkdtemp()
        self._media = override_settings(MEDIA_ROOT=self.media)
        self._media.enable()
        self.admin = make_user('admin', 'Super Admin')
        self.cliente = make_user('cliente')  # ruolo Base dalla registrazione
        self.festa = make_event(self.admin)
        self.api = APIClient()

    def tearDown(self):
        self._media.disable()
        shutil.rmtree(self.media, ignore_errors=True)
        cache.clear()

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def put_showcase(self, user, event_id):
        return self.as_user(user).put('/api/vetrina/impostazioni/', {'showcase_event': event_id}, format='json')


class PermessoTests(VetrinaTestBase):
    def test_permesso_registrato_al_super_admin_non_al_base(self):
        self.assertTrue(AppPermission.objects.filter(codename=Perms.SITE_SHOWCASE_MANAGE).exists())
        super_admin = Role.objects.get(name='Super Admin')
        base = Role.objects.get(name='Base')
        self.assertTrue(super_admin.permissions.filter(codename=Perms.SITE_SHOWCASE_MANAGE).exists())
        self.assertFalse(base.permissions.filter(codename=Perms.SITE_SHOWCASE_MANAGE).exists())
        self.assertFalse(self.cliente.has_app_permission(Perms.SITE_SHOWCASE_MANAGE))

    def test_seed_ricrea_il_permesso_sui_database_vecchi(self):
        from vetrina.apps import seed_site_permissions
        AppPermission.objects.filter(codename=Perms.SITE_SHOWCASE_MANAGE).delete()
        seed_site_permissions(sender=None)
        perm = AppPermission.objects.get(codename=Perms.SITE_SHOWCASE_MANAGE)
        self.assertEqual(perm.category.name, 'Sito')
        self.assertTrue(Role.objects.get(name='Super Admin').permissions.filter(pk=perm.pk).exists())

    def test_base_non_imposta_la_vetrina(self):
        self.assertEqual(self.put_showcase(self.cliente, self.festa.pk).status_code, 403)
        self.assertEqual(self.as_user(self.cliente).get('/api/vetrina/impostazioni/').status_code, 403)
        self.assertIsNone(SiteSettings.load().showcase_event)

    def test_anonimo_non_imposta_la_vetrina(self):
        response = self.api.put('/api/vetrina/impostazioni/', {'showcase_event': self.festa.pk}, format='json')
        self.assertEqual(response.status_code, 401)

    def test_base_non_modifica_il_tema(self):
        response = self.as_user(self.cliente).patch(
            f'/api/vetrina/eventi/{self.festa.pk}/tema/', {'primary_color': '#000000'}, format='json')
        self.assertEqual(response.status_code, 403)
        self.assertFalse(EventTheme.objects.exists())

    def test_ruolo_con_il_solo_permesso_basta(self):
        role = Role.objects.create(name='Allestitori')
        role.permissions.add(AppPermission.objects.get(codename=Perms.SITE_SHOWCASE_MANAGE))
        allestitore = make_user('allestitore', 'Allestitori')
        self.assertEqual(self.put_showcase(allestitore, self.festa.pk).status_code, 200)


class ImpostazioneTests(VetrinaTestBase):
    def test_vetrina_vuota(self):
        response = self.api.get('/api/vetrina/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'event': None, 'theme': None, 'preview': False})

    def test_admin_mette_in_vetrina_un_evento_pubblicato(self):
        response = self.put_showcase(self.admin, self.festa.pk)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['showcase_event'], self.festa.pk)
        self.assertEqual(body['showcase_event_details']['title'], 'Halloween 2027')
        self.assertEqual(body['updated_by_name'], 'admin')
        self.assertTrue(any(e['is_showcase'] for e in body['events']))
        self.assertIn('creepster', [f['value'] for f in body['fonts']])
        self.assertEqual(body['body_fonts'][0], {'value': 'archivo', 'label': 'Archivo (predefinito)'})

        data = self.api.get('/api/vetrina/').json()
        self.assertEqual(data['event']['id'], self.festa.pk)
        self.assertEqual(data['event']['title'], 'Halloween 2027')
        self.assertFalse(data['preview'])
        # senza allestimento salvato: tema predefinito
        self.assertEqual(data['theme']['primary_color'], '#7C3AED')
        self.assertEqual(data['theme']['background_color'], '#FFFFFF')
        self.assertEqual(data['theme']['heading_font'], 'sistema')
        self.assertEqual(data['theme']['body_font'], 'archivo')

    def test_solo_eventi_pubblicati(self):
        for stato in ('DRAFT', 'TO_BE_REFUNDED', 'CONCLUDED', 'ARCHIVED'):
            evento = make_event(self.admin, title=f'Evento {stato}', status=stato)
            response = self.put_showcase(self.admin, evento.pk)
            self.assertEqual(response.status_code, 400, stato)
            self.assertIn('showcase_event', response.json())
        self.assertIsNone(SiteSettings.load().showcase_event)

    def test_evento_inesistente(self):
        self.assertEqual(self.put_showcase(self.admin, 9999).status_code, 400)

    def test_togliere_l_evento_dalla_vetrina(self):
        self.put_showcase(self.admin, self.festa.pk)
        self.assertEqual(self.put_showcase(self.admin, None).status_code, 200)
        self.assertIsNone(self.api.get('/api/vetrina/').json()['event'])

    def test_evento_tornato_in_bozza_sparisce_dalla_vetrina(self):
        self.put_showcase(self.admin, self.festa.pk)
        self.assertIsNotNone(self.api.get('/api/vetrina/').json()['event'])
        self.festa.status = 'DRAFT'
        self.festa.save()  # svuota la cache
        self.assertIsNone(self.api.get('/api/vetrina/').json()['event'])

    def test_evento_concluso_resta_visibile(self):
        self.put_showcase(self.admin, self.festa.pk)
        self.festa.status = 'CONCLUDED'
        self.festa.save()
        self.assertEqual(self.api.get('/api/vetrina/').json()['event']['id'], self.festa.pk)

    def test_cache_breve_svuotata_al_cambio(self):
        self.put_showcase(self.admin, self.festa.pk)
        response = self.api.get('/api/vetrina/')
        self.assertIn('max-age=', response['Cache-Control'])
        prossimo = make_event(self.admin, title='Capodanno 2028', date=datetime.date(2027, 12, 31))
        self.put_showcase(self.admin, prossimo.pk)
        self.assertEqual(self.api.get('/api/vetrina/').json()['event']['title'], 'Capodanno 2028')

    def test_singleton(self):
        SiteSettings(showcase_event=self.festa).save()
        SiteSettings(showcase_event=None).save()
        self.assertEqual(SiteSettings.objects.count(), 1)


class TemaTests(VetrinaTestBase):
    def url(self, event=None):
        return f'/api/vetrina/eventi/{(event or self.festa).pk}/tema/'

    def test_salva_tema_completo(self):
        response = self.as_user(self.admin).patch(self.url(), {
            'primary_color': '#ff6600', 'accent_color': '#7A00CC', 'text_color': '#F5F5F5',
            'surface_color': '#1A1A1A', 'background_color': '#0B0B0B', 'heading_font': 'creepster',
        }, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        theme = EventTheme.objects.get(event=self.festa)
        self.assertEqual(theme.primary_color, '#FF6600')  # normalizzato in maiuscolo
        self.assertEqual(theme.heading_font, 'creepster')
        self.festa.refresh_from_db()
        self.assertEqual(self.festa.background_color, '#0B0B0B')

        self.put_showcase(self.admin, self.festa.pk)
        tema = self.api.get('/api/vetrina/').json()['theme']
        self.assertEqual(tema['primary_color'], '#FF6600')
        self.assertEqual(tema['on_primary_color'], '#000000')
        self.assertEqual(tema['background_color'], '#0B0B0B')
        self.assertEqual(tema['heading_font'], 'creepster')

    def test_colori_non_validi(self):
        client = self.as_user(self.admin)
        for valore in ('red', '#FFF', '#GGGGGG', 'FF6600', '#FF66001', '', 'rgb(0,0,0)', '#ff66;x'):
            for campo in ('primary_color', 'accent_color', 'text_color', 'surface_color', 'background_color'):
                response = client.patch(self.url(), {campo: valore}, format='json')
                self.assertEqual(response.status_code, 400, f'{campo}={valore!r}')
                self.assertIn(campo, response.json())
        self.festa.refresh_from_db()
        self.assertEqual(self.festa.background_color, '#FFFFFF')

    def test_colore_di_sfondo_validato_anche_dall_editor_evento(self):
        response = self.as_user(self.admin).patch(
            f'/api/event/update/{self.festa.pk}/', {'background_color': 'blu'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('background_color', response.json())

    def test_font_fuori_lista(self):
        response = self.as_user(self.admin).patch(self.url(), {'heading_font': 'Comic Sans'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('heading_font', response.json())

    def test_font_del_testo(self):
        client = self.as_user(self.admin)
        response = client.patch(self.url(), {'heading_font': 'unifraktur', 'body_font': 'lora'}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['body_font'], 'lora')
        theme = EventTheme.objects.get(event=self.festa)
        self.assertEqual((theme.heading_font, theme.body_font), ('unifraktur', 'lora'))
        self.put_showcase(self.admin, self.festa.pk)
        tema = self.api.get('/api/vetrina/').json()['theme']
        self.assertEqual((tema['heading_font'], tema['body_font']), ('unifraktur', 'lora'))
        # anteprima: stessi campi
        anteprima = client.get(f'/api/vetrina/?anteprima={self.festa.pk}').json()['theme']
        self.assertEqual(anteprima['body_font'], 'lora')

    def test_font_del_testo_fuori_lista(self):
        client = self.as_user(self.admin)
        for valore in ('Comic Sans', 'creepster', '', 'archivo; color:red'):
            response = client.patch(self.url(), {'body_font': valore}, format='json')
            self.assertEqual(response.status_code, 400, valore)
            self.assertIn('body_font', response.json())

    def test_liste_dei_font_allineate_al_sito(self):
        # Le chiavi del server devono essere le stesse di shared/src/vetrina/fonts.ts
        import re
        fonts_ts = Path(__file__).resolve().parents[2] / 'shared' / 'src' / 'vetrina' / 'fonts.ts'
        if not fonts_ts.exists():
            self.skipTest('shared/ non presente (immagine solo backend)')
        text = fonts_ts.read_text(encoding='utf-8')
        def keys(name):
            block = re.search(name + r'[^=]*=\s*\[(.*?)\n\];', text, re.S).group(1)
            return re.findall(r"key: '([^']+)'", block)
        self.assertEqual(keys('HEADING_FONTS'), [v for v, _ in EventTheme.HEADING_FONT_CHOICES])
        self.assertEqual(keys('BODY_FONTS'), [v for v, _ in EventTheme.BODY_FONT_CHOICES])

    def test_tema_del_prossimo_evento_non_tocca_la_vetrina(self):
        self.put_showcase(self.admin, self.festa.pk)
        prossimo = make_event(self.admin, title='Capodanno 2028', status='DRAFT')
        self.as_user(self.admin).patch(self.url(prossimo), {'primary_color': '#00AA00'}, format='json')
        tema = self.api.get('/api/vetrina/').json()['theme']
        self.assertEqual(tema['primary_color'], '#7C3AED')

    def test_immagini_sfondo_e_social(self):
        client = self.as_user(self.admin)
        response = client.patch(self.url(), {
            'background_image': SimpleUploadedFile('sfondo.gif', GIF, content_type='image/gif'),
            'og_image': SimpleUploadedFile('social.gif', GIF, content_type='image/gif'),
        }, format='multipart')
        self.assertEqual(response.status_code, 200, response.content)
        self.put_showcase(self.admin, self.festa.pk)
        tema = self.api.get('/api/vetrina/').json()['theme']
        self.assertTrue(tema['background_image'].startswith('/media/vetrina/sfondi/'))
        self.assertTrue(tema['og_image'].startswith('/media/vetrina/social/'))

        response = client.patch(self.url(), {'remove_og_image': True}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertFalse(EventTheme.objects.get(event=self.festa).og_image)

    def test_logo_dell_evento(self):
        client = self.as_user(self.admin)
        response = client.patch(self.url(), {
            'logo': SimpleUploadedFile('logo.gif', GIF, content_type='image/gif'),
        }, format='multipart')
        self.assertEqual(response.status_code, 200, response.content)
        self.put_showcase(self.admin, self.festa.pk)
        tema = self.api.get('/api/vetrina/').json()['theme']
        self.assertTrue(tema['logo'].startswith('/media/vetrina/loghi/'))

        response = client.patch(self.url(), {'remove_logo': True}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertFalse(EventTheme.objects.get(event=self.festa).logo)
        self.assertIsNone(self.api.get('/api/vetrina/').json()['theme']['logo'])

    def test_logo_organizzatore_non_va_sopra_la_data(self):
        self.festa.organizer_logo = 'events/logos/organizzatore.png'
        self.festa.save(update_fields=['organizer_logo'])
        self.put_showcase(self.admin, self.festa.pk)
        self.assertIsNone(self.api.get('/api/vetrina/').json()['theme']['logo'])

    def test_file_non_immagine_rifiutato(self):
        response = self.as_user(self.admin).patch(self.url(), {
            'background_image': SimpleUploadedFile('x.gif', b'non sono una gif', content_type='image/gif'),
        }, format='multipart')
        self.assertEqual(response.status_code, 400)

    def test_contrasto(self):
        self.assertEqual(contrast_color('#FFFFFF'), '#000000')
        self.assertEqual(contrast_color('#000000'), '#FFFFFF')
        self.assertEqual(contrast_color('#7C3AED'), '#FFFFFF')
        self.assertEqual(contrast_color('#F59E0B'), '#000000')


class AnteprimaTests(VetrinaTestBase):
    def setUp(self):
        super().setUp()
        self.prossimo = make_event(self.admin, title='Capodanno 2028', status='DRAFT')
        EventTheme.objects.create(event=self.prossimo, primary_color='#00AA00')

    def test_admin_vede_l_anteprima_anche_in_bozza(self):
        response = self.as_user(self.admin).get(f'/api/vetrina/?anteprima={self.prossimo.pk}')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Cache-Control'], 'private, no-store')
        data = response.json()
        self.assertTrue(data['preview'])
        self.assertEqual(data['event']['title'], 'Capodanno 2028')
        self.assertEqual(data['theme']['primary_color'], '#00AA00')

    def test_anteprima_negata_agli_altri(self):
        self.assertEqual(self.api.get(f'/api/vetrina/?anteprima={self.prossimo.pk}').status_code, 401)
        response = self.as_user(self.cliente).get(f'/api/vetrina/?anteprima={self.prossimo.pk}')
        self.assertEqual(response.status_code, 403)
        self.assertNotIn('Capodanno', response.content.decode())

    def test_anteprima_non_finisce_nella_cache_pubblica(self):
        self.as_user(self.admin).get(f'/api/vetrina/?anteprima={self.prossimo.pk}')
        self.assertIsNone(self.api.get('/api/vetrina/').json()['event'])

    def test_anteprima_evento_inesistente_o_non_valido(self):
        client = self.as_user(self.admin)
        self.assertEqual(client.get('/api/vetrina/?anteprima=9999').status_code, 404)
        self.assertEqual(client.get('/api/vetrina/?anteprima=abc').status_code, 400)


class MetaHomeTests(SpaTestBase):
    def setUp(self):
        cache.clear()
        self.media = tempfile.mkdtemp()
        self._media = override_settings(MEDIA_ROOT=self.media)
        self._media.enable()

    def tearDown(self):
        self._media.disable()
        shutil.rmtree(self.media, ignore_errors=True)

    def test_home_senza_vetrina_usa_i_default(self):
        html = self.client.get('/').content.decode()
        self.assertIn('<title>Bus Thorror</title>', html)
        self.assertIn('<meta property="og:image" content="https://busthorror.com/media/og.jpg" />', html)

    def test_home_con_evento_in_vetrina(self):
        event = self.make_event(hero_image='events/heroes/hero.jpg')
        EventTheme.objects.create(event=event, og_image='vetrina/social/og-halloween.jpg')
        SiteSettings(showcase_event=event).save()
        html = self.client.get('/').content.decode()
        self.assertIn('<title>Halloween 2027 · Bus Thorror</title>', html)
        self.assertIn('<meta property="og:title" content="Halloween 2027 · Bus Thorror" />', html)
        self.assertIn('30 ottobre 2027 · Bologna. Due notti di festa', html)
        self.assertIn(
            '<meta property="og:image" content="https://busthorror.com/media/vetrina/social/og-halloween.jpg" />', html)
        self.assertIn('<link rel="canonical" href="https://busthorror.com/" />', html)
        self.assertNotIn('noindex', html)
        # anche /event/<id> usa l'immagine social del tema
        html = self.client.get(f'/event/{event.pk}').content.decode()
        self.assertIn('og-halloween.jpg', html)

    def test_home_senza_immagine_social_usa_la_hero(self):
        event = self.make_event(hero_image='events/heroes/hero.jpg')
        SiteSettings(showcase_event=event).save()
        html = self.client.get('/').content.decode()
        self.assertIn('content="https://busthorror.com/media/events/heroes/hero.jpg"', html)

    def test_home_con_evento_tornato_in_bozza(self):
        event = self.make_event(title='Segreto')
        SiteSettings(showcase_event=event).save()
        Event.objects.filter(pk=event.pk).update(status='DRAFT')
        html = self.client.get('/').content.decode()
        self.assertNotIn('Segreto', html)
        self.assertIn('<title>Bus Thorror</title>', html)

    def test_anteprima_noindex_e_meta_di_default(self):
        event = self.make_event(title='Vetrina attuale')
        SiteSettings(showcase_event=event).save()
        prossimo = self.make_event(title='Non ancora annunciato', status='DRAFT')
        html = self.client.get(f'/?anteprima={prossimo.pk}').content.decode()
        self.assertNotIn('Non ancora annunciato', html)
        self.assertIn('<meta name="robots" content="noindex" />', html)

    def test_vetrina_non_ingoiata_dal_catch_all(self):
        response = self.client.get('/api/vetrina/')
        self.assertEqual(response['Content-Type'], 'application/json')


class ProgrammaSerataTests(VetrinaTestBase):
    """Programma della serata: righe dell'evento nella vetrina, scritte dal pannello."""

    URL = '/api/event/{}/program/'

    def put_program(self, user, rows, event=None):
        event = event or self.festa
        return self.as_user(user).put(self.URL.format(event.pk), {'program': rows}, format='json')

    def showcase_event_json(self):
        SiteSettings.objects.update_or_create(pk=1, defaults={'showcase_event': self.festa})
        cache.clear()
        return self.api.get('/api/vetrina/').json()['event']

    def test_programma_vuoto_di_default(self):
        self.assertEqual(self.showcase_event_json()['program'], [])

    def test_scrittura_e_lettura_ordinata_in_vetrina(self):
        rows = [
            {'time': '22:00', 'title': 'Si aprono i cancelli', 'text': 'Ingresso con il QR.'},
            {'time': '01:00', 'title': 'Concorso dei costumi'},
            {'time': '23:00:00', 'title': 'Primo set', 'text': ''},
        ]
        res = self.put_program(self.admin, rows)
        self.assertEqual(res.status_code, 200, res.content)
        saved = res.json()['program']
        self.assertEqual([r['title'] for r in saved], ['Si aprono i cancelli', 'Concorso dei costumi', 'Primo set'])
        self.assertEqual([r['order'] for r in saved], [0, 1, 2])

        program = self.showcase_event_json()['program']
        self.assertEqual(program, saved)
        self.assertEqual([r['time'] for r in program], ['22:00', '01:00', '23:00'])
        self.assertEqual(set(program[0]), {'id', 'time', 'title', 'text', 'order'})
        self.assertEqual(program[1]['text'], '')

    def test_la_scrittura_sostituisce_la_lista_e_svuota_la_cache(self):
        self.put_program(self.admin, [{'time': '22:00', 'title': 'A'}, {'time': '23:00', 'title': 'B'}])
        self.assertEqual(len(self.showcase_event_json()['program']), 2)
        # la risposta pubblica è in cache: dopo la modifica deve vedersi subito
        self.put_program(self.admin, [{'time': '05:00', 'title': 'Chiusura'}])
        program = self.api.get('/api/vetrina/').json()['event']['program']
        self.assertEqual([r['title'] for r in program], ['Chiusura'])
        self.assertEqual(self.festa.program_items.count(), 1)
        self.put_program(self.admin, [])
        self.assertEqual(self.api.get('/api/vetrina/').json()['event']['program'], [])

    def test_anteprima_mostra_il_programma(self):
        bozza = make_event(self.admin, status='DRAFT', title='Bozza')
        self.put_program(self.admin, [{'time': '21:30', 'title': 'Aperitivo'}], event=bozza)
        res = self.as_user(self.admin).get(f'/api/vetrina/?anteprima={bozza.pk}')
        self.assertEqual([r['time'] for r in res.json()['event']['program']], ['21:30'])

    def test_validazione(self):
        casi = [
            [{'time': '25:00', 'title': 'Ora sbagliata'}],
            [{'time': '22:00', 'title': ''}],
            [{'time': '22:00', 'title': '   '}],
            [{'title': 'Senza ora'}],
            [{'time': '22:00', 'title': 'x' * 121}],
            [{'time': '22:00', 'title': 'Testo lungo', 'text': 'x' * 501}],
            [{'time': '22:00', 'title': f'Riga {n}'} for n in range(31)],
        ]
        for rows in casi:
            with self.subTest(rows=rows[:1]):
                res = self.put_program(self.admin, rows)
                self.assertEqual(res.status_code, 400, res.content)
        self.assertEqual(self.festa.program_items.count(), 0)
        res = self.as_user(self.admin).put(self.URL.format(self.festa.pk), {}, format='json')
        self.assertEqual(res.status_code, 400)
        res = self.put_program(self.admin, [{'time': '22:00', 'title': f'Riga {n}'} for n in range(30)])
        self.assertEqual(res.status_code, 200)

    def test_permessi_come_la_modifica_dell_evento(self):
        rows = [{'time': '22:00', 'title': 'A'}]
        self.assertIn(APIClient().put(self.URL.format(self.festa.pk), {'program': rows}, format='json').status_code, (401, 403))
        self.assertIn(self.put_program(self.cliente, rows).status_code, (403, 404))

        ruolo = Role.objects.create(name='Organizzatore proprio')
        ruolo.permissions.add(AppPermission.objects.get(codename=Perms.EVENTS_EDIT_OWN))
        org = make_user('org')
        org.roles.add(ruolo)
        # l'evento di un altro: niente
        self.assertIn(self.put_program(org, rows).status_code, (403, 404))
        # il proprio: sì
        mio = make_event(org, status='DRAFT', title='Mio')
        self.assertEqual(self.put_program(org, rows, event=mio).status_code, 200)
        self.assertEqual(self.festa.program_items.count(), 0)

    def test_evento_concluso_non_si_modifica(self):
        self.festa.status = 'CONCLUDED'
        self.festa.save()
        res = self.put_program(self.admin, [{'time': '22:00', 'title': 'A'}])
        self.assertEqual(res.status_code, 400)

    def test_solo_put(self):
        res = self.as_user(self.admin).get(self.URL.format(self.festa.pk))
        self.assertEqual(res.status_code, 405)

    def test_cancellato_con_l_evento(self):
        from api.models import EventProgramItem
        bozza = make_event(self.admin, status='DRAFT', title='Bozza')
        self.put_program(self.admin, [{'time': '22:00', 'title': 'A'}], event=bozza)
        bozza.delete()
        self.assertFalse(EventProgramItem.objects.filter(event_id=bozza.pk).exists())
