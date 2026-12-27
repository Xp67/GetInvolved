"""La vetrina già nell'index.html del sito (vetrina/head.py, backend/spa.py)."""
import json
import re
from pathlib import Path
from unittest import mock

from django.core.cache import cache
from django.test import SimpleTestCase

from api.models import Role
from backend.tests_elefix import SpaTestBase

from . import head
from .models import EventTheme, SiteSettings

FIXTURE = Path(__file__).resolve().parents[2] / 'shared' / 'fixtures' / 'vetrina-tema.json'
FONT_FIXTURE = FIXTURE.with_name('vetrina-tema-font.json')
INITIAL_RE = re.compile(r'<script id="vetrina-iniziale" type="application/json">(.*?)</script>', re.DOTALL)

FONT_MAP = {
    'heading': {
        'sistema': {'family': 'system-ui, sans-serif', 'css': '', 'preload': []},
        'creepster': {
            'family': 'Creepster, Impact, system-ui, -apple-system, "Segoe UI", sans-serif',
            'css': "@font-face { font-family: 'Creepster'; src: url(/assets/creepster-latin-AAA.woff2) format('woff2'); }",
            'preload': ['/assets/creepster-latin-AAA.woff2'],
        },
    },
    'body': {
        'archivo': {'family': '"Archivo Variable", sans-serif', 'css': '', 'preload': ['/assets/archivo-latin-BBB.woff2']},
        'inter': {
            'family': '"Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
            'css': "@font-face { font-family: 'Inter Variable'; src: url(/assets/inter-latin-CCC.woff2); }",
            'preload': ['/assets/inter-latin-CCC.woff2'],
        },
    },
}


class ThemeVarsTests(SimpleTestCase):
    def test_same_vars_as_the_site(self):
        # Gli stessi valori di themeToCssVars (theme.ts): li controlla anche Vitest.
        if not FIXTURE.exists():
            self.skipTest('shared/fixtures non disponibile')
        fixture = json.loads(FIXTURE.read_text(encoding='utf-8'))
        self.assertEqual(head.theme_css_vars(fixture['theme'], FONT_MAP), fixture['vars'])

    def test_custom_fonts_same_as_the_site(self):
        # Font scaricati nei media: stesse variabili, stesse @font-face del sito
        # (client/src/vetrina/fonts.ts, controllate da Vitest sullo stesso file).
        if not FONT_FIXTURE.exists():
            self.skipTest('shared/fixtures non disponibile')
        fixture = json.loads(FONT_FIXTURE.read_text(encoding='utf-8'))
        self.assertEqual(head.theme_css_vars(fixture['theme'], FONT_MAP), fixture['vars'])
        preload = []
        for kind in ('heading', 'body'):
            urls, css = head.font_head(head.theme_font(fixture['theme'], kind, FONT_MAP))
            self.assertEqual(css, fixture['font_face_css'][kind])
            preload += urls
        self.assertEqual(preload, fixture['preload'])

    def test_without_font_map_no_font_vars(self):
        css = head.theme_css_vars({'heading_font': 'creepster', 'body_font': 'inter'}, None)
        self.assertNotIn('--v-heading-font', css)
        self.assertNotIn('--v-body-font', css)
        self.assertEqual(css['--v-body-numeric'], 'normal')
        self.assertEqual(css['--v-bg'], '#FFFFFF')

    def test_unknown_font_falls_back(self):
        css = head.theme_css_vars({'heading_font': 'boh', 'body_font': 'boh'}, FONT_MAP)
        self.assertEqual(css['--v-heading-font'], 'system-ui, sans-serif')
        self.assertEqual(css['--v-body-numeric'], 'tabular-nums')

    def test_url_cannot_close_the_style(self):
        css = head.theme_css_vars({'background_image': '/media/a</style><script>.jpg'}, None)
        self.assertEqual(css['--v-bg-image'], 'url("/media/a%3C/style%3E%3Cscript%3E.jpg")')


class FontDescriptorTests(SimpleTestCase):
    """Font da un descrittore qualsiasi (non solo le chiavi in bundle)."""

    payload = {'event': {'id': 1, 'title': 'x'}, 'preview': False}

    def theme(self, **fonts):
        return {'heading_font': 'creepster', 'body_font': 'archivo', 'fonts': fonts}

    def test_custom_descriptor_with_files(self):
        theme = self.theme(heading={
            'family': '"Rubik Glitch", Impact, sans-serif', 'name': 'Rubik Glitch',
            'files': [
                {'url': '/media/vetrina/font/rubik-400.woff2', 'weight': '400', 'preload': True},
                {'url': '/media/vetrina/font/rubik-400-ext.woff2', 'unicode_range': 'U+0100-024F'},
            ],
        })
        html = head.head_tags({**self.payload, 'theme': theme}, fonts=FONT_MAP)
        self.assertIn('href="/media/vetrina/font/rubik-400.woff2"', html)
        self.assertNotIn('href="/media/vetrina/font/rubik-400-ext.woff2"', html)
        self.assertIn("@font-face { font-family: 'Rubik Glitch'; font-style: normal; font-display: swap; "
                      "font-weight: 400; src: url(/media/vetrina/font/rubik-400.woff2) format('woff2'); }", html)
        self.assertIn('unicode-range: U+0100-024F', html)
        self.assertIn('--v-heading-font:"Rubik Glitch", Impact, sans-serif;', html)
        self.assertNotIn('Creepster', html)  # il descrittore vince sulla chiave
        self.assertIn('archivo-latin-BBB', html)  # il testo resta quello in bundle

    def test_custom_descriptor_with_css(self):
        theme = self.theme(body={'family': 'Foo, sans-serif', 'css': "@font-face { font-family: 'Foo'; }</style>",
                                 'preload': ['https://cdn.example.com/foo.woff2']})
        html = head.head_tags({**self.payload, 'theme': theme}, fonts=None)
        self.assertIn("@font-face { font-family: 'Foo'; }style>", html)
        self.assertEqual(html.count('</style>'), 1)
        self.assertIn('href="https://cdn.example.com/foo.woff2"', html)

    def test_unsafe_descriptor_values_are_dropped(self):
        theme = self.theme(heading={'family': 'X', 'name': "X'; } body { color: red",
                                    'files': [{'url': '/media/a.woff2', 'preload': True}]},
                           body={'family': 'Y', 'name': 'Y', 'preload': ['javascript:alert(1)', '//evil/x.woff2'],
                                 'files': [{'url': '/media/b".woff2'}, {'url': '/media/c.woff2', 'weight': '400;}'}]})
        html = head.head_tags({**self.payload, 'theme': theme}, fonts=None)
        self.assertNotIn('@font-face', html)
        self.assertNotIn('rel="preload"', html)


class ShowcaseHeadTests(SpaTestBase):
    def setUp(self):
        cache.clear()
        self.event = self.make_event(title='Bus Thorror', background_color='#0b0b0f')
        EventTheme.objects.create(
            event=self.event, primary_color='#E11D48', text_color='#F5F5F5',
            heading_font='creepster', body_font='inter',
        )
        SiteSettings.objects.update_or_create(pk=1, defaults={'showcase_event': self.event})
        cache.clear()
        (self.dist / '.vite').mkdir(exist_ok=True)
        self.map_path = self.dist / head.FONT_MAP_FILE
        self.map_path.write_text(json.dumps(FONT_MAP), encoding='utf-8')

    def tearDown(self):
        self.map_path.unlink(missing_ok=True)
        cache.clear()

    def html(self, url='/'):
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200)
        return response.content.decode()

    def initial(self, html):
        match = INITIAL_RE.search(html)
        self.assertIsNotNone(match, 'manca <script id="vetrina-iniziale">')
        return json.loads(match.group(1))

    def test_theme_data_and_fonts_in_head(self):
        html = self.html()
        head_html = html.split('</head>', 1)[0]
        data = self.initial(head_html)
        self.assertEqual(data['event']['title'], 'Bus Thorror')
        self.assertEqual(data['theme']['heading_font'], 'creepster')
        self.assertFalse(data['preview'])
        self.assertIn('<style id="vetrina-tema">:root{--v-bg:#0B0B0F;', head_html)
        self.assertIn('--v-primary:#E11D48;', head_html)
        self.assertIn('--v-heading-font:Creepster, Impact', head_html)
        self.assertIn('html{background-color:#0B0B0F}', head_html)
        self.assertIn("@font-face { font-family: 'Creepster'", head_html)
        self.assertIn(
            '<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/creepster-latin-AAA.woff2" />',
            head_html,
        )
        self.assertIn('href="/assets/inter-latin-CCC.woff2"', head_html)
        self.assertNotIn('archivo-latin-BBB', head_html)  # il testo è in Inter
        # dopo <meta charset>, che resta il primo tag
        self.assertLess(head_html.index('charset'), head_html.index('rel="preload"'))
        # i dati sono gli stessi di GET /api/vetrina/
        self.assertEqual(data, self.client.get('/api/vetrina/').json())

    def test_every_site_page_has_it(self):
        for url in ('/biglietti', '/profile', '/giochi/'):
            self.assertIn('id="vetrina-tema"', self.html(url), url)

    def test_escaping(self):
        self.event.title = '</script><script>alert("x")</script> & <!--'
        self.event.save()
        html = self.html()
        self.assertNotIn('<script>alert(', html)
        self.assertEqual(html.count('</script>'), html.count('<script'))
        self.assertEqual(self.initial(html)['event']['title'], '</script><script>alert("x")</script> & <!--')
        self.assertIn('\\u003C/script\\u003E', html)

    def test_no_showcase_event(self):
        SiteSettings.objects.filter(pk=1).update(showcase_event=None)
        cache.clear()
        html = self.html()
        self.assertEqual(self.initial(html), {'event': None, 'theme': None, 'preview': False})
        self.assertNotIn('vetrina-tema', html)
        self.assertNotIn('rel="preload"', html)

    def test_draft_showcase_is_not_leaked(self):
        self.event.status = 'DRAFT'
        self.event.title = 'Festa segreta'
        self.event.save()
        html = self.html()
        self.assertIsNone(self.initial(html)['event'])
        self.assertNotIn('Festa segreta', html)

    def test_cache_invalidated_when_vetrina_changes(self):
        self.assertIn('--v-primary:#E11D48;', self.html())
        theme = self.event.theme
        theme.primary_color = '#22C55E'
        theme.save()  # il segnale di vetrina/apps.py svuota la cache
        html = self.html()
        self.assertIn('--v-primary:#22C55E;', html)
        self.assertEqual(self.initial(html)['theme']['primary_color'], '#22C55E')
        other = self.make_event(title='Altra festa')
        settings_row = SiteSettings.objects.get(pk=1)
        settings_row.showcase_event = other
        settings_row.save()
        self.assertEqual(self.initial(self.html())['event']['title'], 'Altra festa')

    def test_preview_not_injected(self):
        # Anonimo con ?anteprima: niente dati, né della vetrina né dell'evento chiesto.
        hidden = self.make_event(title='Segretissimo', status='DRAFT')
        html = self.html(f'/?anteprima={hidden.pk}')
        self.assertNotIn('vetrina-iniziale', html)
        self.assertNotIn('vetrina-tema', html)
        self.assertNotIn('Segretissimo', html)
        # neanche per un admin: l'anteprima la chiede il sito con le credenziali
        admin = self.make_event(title='x').organizer
        admin.roles.add(Role.objects.get(name='Super Admin'))
        self.client.force_login(admin)
        self.assertNotIn('vetrina-iniziale', self.html(f'/?anteprima={hidden.pk}'))

    def test_missing_or_broken_font_map(self):
        self.map_path.unlink()
        html = self.html()
        self.assertIn('id="vetrina-tema"', html)
        self.assertIn('--v-bg:#0B0B0F;', html)
        self.assertNotIn('rel="preload"', html)
        self.assertNotIn('--v-heading-font', html)
        self.map_path.write_text('{rotto', encoding='utf-8')
        with self.assertLogs('vetrina.head', 'WARNING'):
            html = self.html()
        self.assertIn('--v-bg:#0B0B0F;', html)
        self.assertNotIn('rel="preload"', html)

    def test_error_does_not_break_the_page(self):
        with mock.patch('vetrina.head.head_tags', side_effect=RuntimeError('db')), \
                self.assertLogs('backend.spa', 'ERROR'):
            html = self.html('/biglietti')
        self.assertIn('id="root"', html)
        self.assertNotIn('vetrina-iniziale', html)

    def test_admin_panel_untouched(self):
        self.assertNotIn('vetrina-iniziale', self.client.get('/gestione/').content.decode())
