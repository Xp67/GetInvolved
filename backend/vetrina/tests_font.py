"""Font della vetrina da Google Fonts o da un indirizzo (rete.py, font_caricati.py,
google_fonts.py, viste ``/api/vetrina/font/...``). Rete sempre finta."""
import json
from unittest import mock

from django.core.cache import cache
from django.core.files.storage import default_storage
from django.test import SimpleTestCase, override_settings

from . import font_caricati, google_fonts, head, rete, services
from .models import EventTheme, FontCaricato, SiteSettings
from .tests import VetrinaTestBase, make_user

WOFF2 = b'wOF2' + b'\x00' * 60
WOFF = b'wOFF' + b'\x00' * 60
TTF = b'\x00\x01\x00\x00' + b'\x00' * 60
LATIN = 'U+0000-00FF, U+0131, U+0152-0153'
LATIN_EXT = 'U+0100-02BA, U+02BD-02C5'

GOOGLE_CSS = f"""/* cyrillic */
@font-face {{
  font-family: 'Lora';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/cyr.woff2) format('woff2');
  unicode-range: U+0400-045F;
}}
/* latin-ext */
@font-face {{
  font-family: 'Lora';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/ext.woff2) format('woff2');
  unicode-range: {LATIN_EXT};
}}
/* latin */
@font-face {{
  font-family: 'Lora';
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/latin.woff2) format('woff2');
  unicode-range: {LATIN};
}}
"""

CREEPSTER_CSS = f"""/* latin */
@font-face {{
  font-family: 'Creepster';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/creepster/latin.woff2) format('woff2');
  unicode-range: {LATIN};
}}
"""

METADATA = {
    'axisRegistry': [],
    'familyMetadataList': [
        {'family': 'Creepster', 'category': 'Display', 'subsets': ['menu', 'latin'], 'fonts': {'400': {}},
         'axes': [], 'popularity': 300, 'isOpenSource': True, 'isBrandFont': False},
        {'family': 'Lora', 'category': 'Serif', 'subsets': ['latin', 'latin-ext', 'cyrillic'],
         'fonts': {'400': {}, '400i': {}, '700': {}}, 'axes': [{'tag': 'wght', 'min': 400.0, 'max': 700.0}],
         'popularity': 22, 'isOpenSource': True},
        {'family': 'Noto Sans JP', 'category': 'Sans Serif', 'subsets': ['japanese'], 'fonts': {'400': {}},
         'popularity': 5},
        {'family': 'Brand Sans', 'category': 'Sans Serif', 'subsets': ['latin'], 'fonts': {'400': {}},
         'popularity': 1, 'isBrandFont': True},
        {'family': 'Nosifer', 'category': 'Display', 'subsets': ['latin'], 'fonts': {'400': {}}, 'popularity': 900},
        {'family': 'Inconsolata', 'category': 'Monospace', 'subsets': ['latin'], 'fonts': {'700': {}},
         'popularity': 50},
    ],
}

API_LIST = {
    'items': [
        {'family': 'Roboto', 'category': 'sans-serif', 'variants': ['regular', 'italic', '700'],
         'subsets': ['latin'], 'axes': [{'tag': 'wght', 'start': 100, 'end': 900}]},
        {'family': 'Creepster', 'category': 'display', 'variants': ['regular'], 'subsets': ['latin']},
    ],
}


class FakeResponse:
    def __init__(self, status=200, body=b'', headers=None):
        self.status = status
        self._body = body
        self._headers = {k.lower(): v for k, v in (headers or {}).items()}

    def getheader(self, name, default=None):
        return self._headers.get(name.lower(), default)

    def read(self, n):
        chunk, self._body = self._body[:n], self._body[n:]
        return chunk


class FakeNet:
    """Rete finta: ``routes`` da URL a (status, body, headers) e ``dns`` da nome a IP."""

    def __init__(self, routes=None, dns=None):
        self.routes = dict(routes or {})
        self.dns = {'fonts.google.com': '142.250.180.14', 'fonts.googleapis.com': '142.250.180.10',
                    'fonts.gstatic.com': '142.250.180.3', 'www.googleapis.com': '142.250.180.42',
                    'cdn.esempio.it': '93.184.216.34', **(dns or {})}
        self.requests = []

    def resolve(self, host, port):
        if host not in self.dns:
            raise OSError('nxdomain')
        value = self.dns[host]
        return value if isinstance(value, list) else [value]

    def request(self, host, ip, port, path, headers, timeout):
        url = f'https://{host}{path}'
        self.requests.append((url, ip))
        route = self.routes.get(url)
        if route is None:
            return FakeResponse(404)
        status, body, hdrs = (route + ({},))[:3] if isinstance(route, tuple) else (200, route, {})
        return FakeResponse(status, body, hdrs)

    def __enter__(self):
        self._patches = [
            mock.patch.object(rete, '_resolve', self.resolve),
            mock.patch.object(rete, '_request', self.request),
        ]
        for p in self._patches:
            p.start()
        return self

    def __exit__(self, *exc):
        for p in self._patches:
            p.stop()


# ─── rete ────────────────────────────────────────────────────────────────────

class ReteTests(SimpleTestCase):
    def test_happy_path(self):
        with FakeNet({'https://cdn.esempio.it/f.woff2': (200, WOFF2, {'Content-Type': 'font/woff2'})}) as net:
            got = rete.fetch('https://cdn.esempio.it/f.woff2', 1000)
        self.assertEqual(got.body, WOFF2)
        self.assertEqual(got.content_type, 'font/woff2')
        # connessione all'IP controllato
        self.assertEqual(net.requests, [('https://cdn.esempio.it/f.woff2', '93.184.216.34')])

    def assert_blocked(self, url, code, **net):
        with FakeNet(**net) as fake:
            with self.assertRaises(rete.FetchError) as ctx:
                rete.fetch(url, 1000)
        self.assertEqual(ctx.exception.code, code)
        return fake

    def test_only_https(self):
        fake = self.assert_blocked('http://cdn.esempio.it/f.woff2', 'solo_https')
        self.assertEqual(fake.requests, [])
        self.assert_blocked('ftp://cdn.esempio.it/f.woff2', 'solo_https')
        self.assert_blocked('file:///etc/passwd', 'solo_https')

    def test_private_ip_after_dns(self):
        for ip in ('10.0.0.5', '192.168.1.1', '172.16.0.1', '127.0.0.1', '169.254.169.254', '100.64.0.1',
                   '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '224.0.0.1'):
            fake = self.assert_blocked('https://interno.esempio.it/f.woff2', 'rete_interna',
                                       dns={'interno.esempio.it': ip})
            self.assertEqual(fake.requests, [], ip)

    def test_one_private_address_is_enough(self):
        self.assert_blocked('https://misto.esempio.it/f', 'rete_interna',
                            dns={'misto.esempio.it': ['93.184.216.34', '10.0.0.1']})

    def test_ip_literals(self):
        self.assert_blocked('https://127.0.0.1/f', 'rete_interna')
        self.assert_blocked('https://[::1]/f', 'rete_interna')
        self.assert_blocked('https://169.254.169.254/latest/meta-data/', 'rete_interna')

    def test_redirect_to_private_blocked(self):
        fake = self.assert_blocked(
            'https://cdn.esempio.it/f.woff2', 'rete_interna',
            routes={'https://cdn.esempio.it/f.woff2': (302, b'', {'Location': 'https://intranet.esempio.it/x'})},
            dns={'intranet.esempio.it': '192.168.0.10'},
        )
        self.assertEqual(len(fake.requests), 1)

    def test_redirect_to_http_blocked(self):
        self.assert_blocked(
            'https://cdn.esempio.it/f.woff2', 'solo_https',
            routes={'https://cdn.esempio.it/f.woff2': (301, b'', {'Location': 'http://cdn.esempio.it/f.woff2'})},
        )

    def test_redirect_followed_and_limited(self):
        routes = {'https://cdn.esempio.it/a': (302, b'', {'Location': '/b'}),
                  'https://cdn.esempio.it/b': (200, b'ok')}
        with FakeNet(routes):
            self.assertEqual(rete.fetch('https://cdn.esempio.it/a', 10).url, 'https://cdn.esempio.it/b')
        loop = {'https://cdn.esempio.it/a': (302, b'', {'Location': '/a'})}
        self.assert_blocked('https://cdn.esempio.it/a', 'redirect', routes=loop)

    def test_port_and_credentials(self):
        self.assert_blocked('https://cdn.esempio.it:8443/f', 'porta_non_ammessa')
        self.assert_blocked('https://utente:pw@cdn.esempio.it/f', 'url_non_valido')

    def test_oversize(self):
        big = b'x' * 2000
        self.assert_blocked('https://cdn.esempio.it/f', 'troppo_grande',
                            routes={'https://cdn.esempio.it/f': (200, big, {'Content-Length': '2000'})})
        # anche senza Content-Length: ci si ferma leggendo
        self.assert_blocked('https://cdn.esempio.it/f', 'troppo_grande',
                            routes={'https://cdn.esempio.it/f': (200, big)})

    def test_http_error(self):
        self.assert_blocked('https://cdn.esempio.it/manca', 'http')

    def test_dns_failure(self):
        self.assert_blocked('https://nessuno.esempio.it/f', 'dns')


# ─── CSS ─────────────────────────────────────────────────────────────────────

class CssTests(SimpleTestCase):
    def test_google_css_body_keeps_latin_and_latin_ext(self):
        faces = font_caricati.select_faces(font_caricati.parse_css(GOOGLE_CSS, 'https://fonts.googleapis.com/css2'), 'body')
        self.assertEqual([f.subset for f in faces], ['latin', 'latin-ext'])
        self.assertEqual(faces[0].weight, '400 700')
        self.assertEqual(faces[0].unicode_range, LATIN)
        self.assertEqual(faces[0].format, 'woff2')

    def test_only_allowed_fields_survive(self):
        css = """
        @import url(https://evil.esempio.it/x.css);
        body { background: url(https://evil.esempio.it/track.png) }
        @font-face {
          font-family: "Mio Font"; font-weight: bold; font-style: italic;
          src: url(data:font/woff2;base64,AAAA) format('woff2'),
               url(http://insicuro.esempio.it/f.woff2) format('woff2'),
               url('../font/mio.woff') format('woff'), url(mio.ttf);
          unicode-range: U+0000-00FF, expression(alert(1));
          content: '</style><script>';
        }
        @font-face { font-family: '</style>'; src: url(x.woff2); }
        @font-face { font-family: Senza; }
        """
        faces = font_caricati.parse_css(css, 'https://cdn.esempio.it/css/mio.css')
        self.assertEqual(len(faces), 1)
        face = faces[0]
        self.assertEqual(face.family, 'Mio Font')
        self.assertEqual(face.url, 'https://cdn.esempio.it/font/mio.woff')
        self.assertEqual(face.format, 'woff')
        self.assertEqual((face.weight, face.style), ('700', 'italic'))
        self.assertEqual(face.unicode_range, '')  # range non valido: tolto

    def test_heading_picks_regular_then_bold(self):
        def css(*weights):
            return ''.join(f"@font-face{{font-family:X;font-weight:{w};src:url(https://a.it/{str(w).replace(' ', '-')}.woff2)}}" for w in weights)
        pick = lambda c, kind='heading': [f.weight for f in font_caricati.select_faces(font_caricati.parse_css(c, 'https://a.it/'), kind)]
        self.assertEqual(pick(css(300, 400, 700)), ['400'])
        self.assertEqual(pick(css(300, 700, 900)), ['700'])
        self.assertEqual(pick(css(100, 300)), ['300'])
        self.assertEqual(pick(css(300, 400, 600, 700), 'body'), ['400', '700'])
        self.assertEqual(pick(css('100 900'), 'body'), ['100 900'])

    def test_magic_bytes(self):
        self.assertEqual(font_caricati.font_format(WOFF2), 'woff2')
        self.assertEqual(font_caricati.font_format(WOFF), 'woff')
        self.assertEqual(font_caricati.font_format(TTF), 'truetype')
        self.assertEqual(font_caricati.font_format(b'OTTO1234'), 'opentype')
        self.assertIsNone(font_caricati.font_format(b'<html>'))
        self.assertIsNone(font_caricati.font_format(b'\x89PNG'))


# ─── catalogo ────────────────────────────────────────────────────────────────

class CatalogoTests(VetrinaTestBase):
    URL = '/api/vetrina/font/google/'

    def metadata_net(self, **extra):
        return FakeNet({google_fonts.METADATA_URL: json.dumps(METADATA).encode(), **extra})

    def test_permission(self):
        self.assertEqual(self.api.get(self.URL).status_code, 401)
        self.assertEqual(self.as_user(self.cliente).get(self.URL).status_code, 403)
        self.assertEqual(self.as_user(self.cliente).post(self.URL, {'family': 'Lora', 'kind': 'body'}).status_code, 403)
        self.assertEqual(
            self.as_user(self.cliente).post('/api/vetrina/font/indirizzo/', {'url': 'https://cdn.esempio.it/f.woff2', 'kind': 'body'}).status_code,
            403)

    def test_search_from_public_metadata_and_cache(self):
        with self.metadata_net() as net:
            body = self.as_user(self.admin).get(self.URL).json()
            self.assertEqual(body['fonte'], 'metadata')
            # per popolarità; via i font senza latin e quelli di marca
            self.assertEqual([f['family'] for f in body['risultati']], ['Lora', 'Inconsolata', 'Creepster', 'Nosifer'])
            lora = body['risultati'][0]
            self.assertEqual(lora['category'], 'serif')
            self.assertEqual(lora['wght'], [400, 700])
            self.assertIn('OFL', lora['license'])
            self.assertEqual(
                [f['family'] for f in self.as_user(self.admin).get(self.URL, {'categoria': 'display'}).json()['risultati']],
                ['Creepster', 'Nosifer'])
            self.assertEqual(
                [f['family'] for f in self.as_user(self.admin).get(self.URL, {'q': 'cree'}).json()['risultati']],
                ['Creepster'])
            page = self.as_user(self.admin).get(self.URL, {'per_pagina': 3, 'pagina': 2}).json()
            self.assertEqual((page['totale'], page['pagine'], page['pagina']), (4, 2, 2))
            self.assertEqual([f['family'] for f in page['risultati']], ['Nosifer'])
        # una sola richiesta a Google: il resto dalla cache
        self.assertEqual(len(net.requests), 1)

    def test_metadata_with_xssi_prefix(self):
        with FakeNet({google_fonts.METADATA_URL: b")]}'\n" + json.dumps(METADATA).encode()}):
            self.assertEqual(self.as_user(self.admin).get(self.URL).json()['totale'], 4)

    @override_settings(GOOGLE_FONTS_API_KEY='chiave-finta')
    def test_developer_api_when_key_configured(self):
        url = (f'{google_fonts.API_URL}?key=chiave-finta&sort=popularity&capability=VF')
        with FakeNet({url: json.dumps(API_LIST).encode()}) as net:
            body = self.as_user(self.admin).get(self.URL).json()
        self.assertEqual(body['fonte'], 'api')
        self.assertEqual([f['family'] for f in body['risultati']], ['Roboto', 'Creepster'])
        self.assertEqual(body['risultati'][0]['weights'], [400, 700])
        self.assertEqual(body['risultati'][0]['wght'], [100, 900])
        self.assertTrue(net.requests[0][0].startswith('https://www.googleapis.com/webfonts/v1/webfonts?'))

    def test_catalog_down(self):
        with FakeNet({google_fonts.METADATA_URL: (500, b'')}) as net:
            response = self.as_user(self.admin).get(self.URL)
            self.assertEqual(response.status_code, 502)
            self.assertEqual(self.as_user(self.admin).get(self.URL).status_code, 502)
        # per qualche minuto non si richiama Google
        self.assertEqual(len(net.requests), 1)


# ─── download da Google Fonts ────────────────────────────────────────────────

class GoogleDownloadTests(VetrinaTestBase):
    URL = '/api/vetrina/font/google/'
    LORA_CSS = 'https://fonts.googleapis.com/css2?family=Lora:wght@400..700&display=swap'
    CREEPSTER_CSS = 'https://fonts.googleapis.com/css2?family=Creepster:wght@400&display=swap'

    def net(self):
        return FakeNet({
            google_fonts.METADATA_URL: json.dumps(METADATA).encode(),
            self.LORA_CSS: (200, GOOGLE_CSS.encode(), {'Content-Type': 'text/css'}),
            self.CREEPSTER_CSS: (200, CREEPSTER_CSS.encode(), {'Content-Type': 'text/css'}),
            'https://fonts.gstatic.com/s/lora/latin.woff2': WOFF2,
            'https://fonts.gstatic.com/s/lora/ext.woff2': WOFF2 + b'ext',
            'https://fonts.gstatic.com/s/lora/cyr.woff2': WOFF2,
            'https://fonts.gstatic.com/s/creepster/latin.woff2': WOFF2,
        })

    def test_download_store_and_use(self):
        admin = self.as_user(self.admin)
        with self.net() as net:
            response = admin.post(self.URL, {'family': 'lora', 'kind': 'body'}, format='json')
            self.assertEqual(response.status_code, 201, response.content)
            font = response.json()['font']
            requested = [u for u, _ in net.requests]
            # mai il cirillico
            self.assertNotIn('https://fonts.gstatic.com/s/lora/cyr.woff2', requested)
            # di nuovo: lo stesso, senza scaricare
            before = len(net.requests)
            again = admin.post(self.URL, {'family': 'Lora', 'kind': 'body'}, format='json').json()['font']
            self.assertEqual(again['id'], font['id'])
            self.assertEqual(len(net.requests), before)
            heading = admin.post(self.URL, {'family': 'Creepster', 'kind': 'heading'}, format='json').json()['font']

        self.assertEqual((font['family'], font['source'], font['kind'], font['category']), ('Lora', 'google', 'body', 'serif'))
        self.assertIn('OFL', font['license'])
        self.assertEqual(font['source_url'], self.LORA_CSS)
        record = FontCaricato.objects.get(pk=font['id'])
        self.assertEqual(len(record.files), 2)
        for f in record.files:
            self.assertTrue(f['path'].startswith('vetrina/font/'))
            self.assertTrue(default_storage.exists(f['path']))
        desc = font['descriptor']
        self.assertTrue(desc['family'].startswith(f'"{record.css_name}", Georgia'))
        self.assertTrue(all(f['url'].startswith('/media/vetrina/font/') for f in desc['files']))
        self.assertEqual([f['preload'] for f in desc['files']], [True, False])  # solo latin

        # scelto nell'allestimento: il payload pubblico porta i descrittori
        patch = admin.patch(f'/api/vetrina/eventi/{self.festa.pk}/tema/',
                            {'body_font_custom': font['id'], 'heading_font_custom': heading['id']}, format='json')
        self.assertEqual(patch.status_code, 200, patch.content)
        self.assertEqual(patch.json()['body_font_custom_info']['family'], 'Lora')
        SiteSettings.objects.update_or_create(pk=1, defaults={'showcase_event': self.festa})
        theme = self.api.get('/api/vetrina/').json()['theme']
        self.assertEqual(theme['fonts']['body']['name'], record.css_name)
        self.assertEqual(theme['fonts']['heading']['label'], 'Creepster')
        self.assertTrue(theme['fonts']['heading']['family'].endswith(', Impact, system-ui, -apple-system, "Segoe UI", sans-serif'))

        # in <head>: preload e @font-face sui media, nessun indirizzo di Google
        html = head.head_tags(services.public_payload(), fonts=None)
        latin = desc['files'][0]['url']
        self.assertIn(f'<link rel="preload" as="font" type="font/woff2" crossorigin href="{latin}" />', html)
        self.assertIn(f"font-family: '{record.css_name}'", html)
        self.assertIn(f'src: url({latin})', html)
        self.assertIn('font-weight: 400 700', html)
        self.assertIn(f'unicode-range: {LATIN}', html)
        self.assertNotIn('googleapis', html)
        self.assertNotIn('gstatic', html)
        css = head.theme_css_vars(theme, None)
        self.assertEqual(css['--v-body-font'], desc['family'])
        self.assertEqual(css['--v-body-numeric'], 'normal')

        # tornare al font in bundle
        back = admin.patch(f'/api/vetrina/eventi/{self.festa.pk}/tema/', {'body_font_custom': None}, format='json')
        self.assertIsNone(back.json()['body_font_custom'])
        self.assertIsNone(self.api.get('/api/vetrina/').json()['theme']['fonts']['body'])

    def test_multipart_empty_string_clears(self):
        theme = EventTheme.objects.create(event=self.festa)
        with self.net():
            font = self.as_user(self.admin).post(self.URL, {'family': 'Lora', 'kind': 'body'}).json()['font']
        theme.body_font_custom_id = font['id']
        theme.save()
        response = self.as_user(self.admin).patch(f'/api/vetrina/eventi/{self.festa.pk}/tema/', {'body_font_custom': ''})
        self.assertEqual(response.status_code, 200, response.content)
        theme.refresh_from_db()
        self.assertIsNone(theme.body_font_custom)

    def test_kind_must_match(self):
        with self.net():
            font = self.as_user(self.admin).post(self.URL, {'family': 'Creepster', 'kind': 'heading'}, format='json').json()['font']
        response = self.as_user(self.admin).patch(
            f'/api/vetrina/eventi/{self.festa.pk}/tema/', {'body_font_custom': font['id']}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('body_font_custom', response.json())

    def test_unknown_family_and_bad_request(self):
        with self.net() as net:
            self.assertEqual(self.as_user(self.admin).post(self.URL, {'family': 'Nessuno', 'kind': 'body'}).status_code, 400)
            self.assertEqual(self.as_user(self.admin).post(self.URL, {'family': 'Lora', 'kind': 'altro'}).status_code, 400)
        self.assertEqual([u for u, _ in net.requests], [google_fonts.METADATA_URL])
        self.assertFalse(FontCaricato.objects.exists())

    def test_css2_urls(self):
        lora = {'family': 'Lora', 'weights': [400, 700], 'wght': [400, 700]}
        self.assertEqual(google_fonts.css2_url(lora, 'body'), self.LORA_CSS)
        self.assertEqual(google_fonts.css2_url(lora, 'heading'), 'https://fonts.googleapis.com/css2?family=Lora:wght@400&display=swap')
        static = {'family': 'Open Sans Condensed', 'weights': [300, 700], 'wght': None}
        self.assertEqual(google_fonts.css2_url(static, 'heading'),
                         'https://fonts.googleapis.com/css2?family=Open+Sans+Condensed:wght@700&display=swap')
        self.assertEqual(google_fonts.axis_spec(static, 'body'), ':wght@300;700')
        self.assertEqual(google_fonts.axis_spec({'weights': [100, 900], 'wght': None}, 'heading'), ':wght@100')


# ─── da un indirizzo ─────────────────────────────────────────────────────────

class UrlDownloadTests(VetrinaTestBase):
    URL = '/api/vetrina/font/indirizzo/'

    def post(self, url, kind='heading', **extra):
        return self.as_user(self.admin).post(self.URL, {'url': url, 'kind': kind, **extra}, format='json')

    def test_css_happy_path(self):
        css = ("@font-face { font-family: 'Strega'; font-weight: 400; src: url(strega.woff2) format('woff2'), url(strega.woff) format('woff'); }"
               "@font-face { font-family: 'Strega'; font-weight: 700; src: url(strega-b.woff2) format('woff2'); }")
        routes = {
            'https://cdn.esempio.it/font/strega.css': (200, css.encode(), {'Content-Type': 'text/css'}),
            'https://cdn.esempio.it/font/strega.woff2': WOFF2,
            'https://cdn.esempio.it/font/strega-b.woff2': WOFF2,
        }
        with FakeNet(routes) as net:
            response = self.post('https://cdn.esempio.it/font/strega.css', 'body')
        self.assertEqual(response.status_code, 201, response.content)
        font = response.json()['font']
        self.assertEqual((font['family'], font['source'], font['license']), ('Strega', 'indirizzo', ''))
        self.assertEqual([f['weight'] for f in font['descriptor']['files']], ['400', '700'])
        self.assertNotIn('https://cdn.esempio.it/font/strega.woff', [u for u, _ in net.requests])
        # il CSS di partenza non si salva
        record = FontCaricato.objects.get(pk=font['id'])
        self.assertEqual(set(record.files[0]), {'path', 'weight', 'style', 'format', 'unicode_range', 'subset'})

    def test_google_css_url(self):
        url = 'https://fonts.googleapis.com/css2?family=Creepster&display=swap'
        routes = {url: (200, CREEPSTER_CSS.encode(), {'Content-Type': 'text/css'}),
                  'https://fonts.gstatic.com/s/creepster/latin.woff2': WOFF2,
                  google_fonts.METADATA_URL: json.dumps(METADATA).encode()}
        with FakeNet(routes):
            font = self.post(url).json()['font']
        self.assertEqual((font['family'], font['source'], font['category']), ('Creepster', 'google', 'display'))
        self.assertIn('OFL', font['license'])

    def test_direct_font_file(self):
        with FakeNet({'https://cdn.esempio.it/Zucca-Regular.ttf': TTF}) as net:
            response = self.post('https://cdn.esempio.it/Zucca-Regular.ttf')
        self.assertEqual(response.status_code, 201, response.content)
        font = response.json()['font']
        self.assertEqual(font['family'], 'Zucca')
        self.assertEqual(font['descriptor']['files'][0]['format'], 'truetype')
        self.assertTrue(font['descriptor']['files'][0]['url'].endswith('.ttf'))
        self.assertEqual(len(net.requests), 1)  # scaricato una volta sola

    def test_family_name_given(self):
        with FakeNet({'https://cdn.esempio.it/x.woff2': WOFF2}):
            font = self.post('https://cdn.esempio.it/x.woff2', family='La Mia Strega').json()['font']
        self.assertEqual(font['family'], 'La Mia Strega')

    def assert_refused(self, response, code):
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json()['code'], code)
        self.assertFalse(FontCaricato.objects.exists())

    def test_wrong_magic_bytes(self):
        with FakeNet({'https://cdn.esempio.it/f.woff2': b'<html>non sono un font</html>'}):
            self.assert_refused(self.post('https://cdn.esempio.it/f.woff2'), 'non_font')
        css = "@font-face { font-family: X; src: url(https://cdn.esempio.it/finto.woff2); }"
        with FakeNet({'https://cdn.esempio.it/x.css': css.encode(), 'https://cdn.esempio.it/finto.woff2': b'\x89PNG....'}):
            self.assert_refused(self.post('https://cdn.esempio.it/x.css'), 'non_font')

    def test_http_refused(self):
        with FakeNet() as net:
            self.assert_refused(self.post('http://cdn.esempio.it/f.woff2'), 'solo_https')
        self.assertEqual(net.requests, [])

    def test_private_ip_refused(self):
        with FakeNet(dns={'nas.casa.it': '192.168.1.20'}) as net:
            self.assert_refused(self.post('https://nas.casa.it/f.woff2'), 'rete_interna')
        self.assertEqual(net.requests, [])

    def test_css_pointing_to_private_ip_refused(self):
        css = "@font-face { font-family: X; src: url(https://metadata.esempio.it/f.woff2); }"
        with FakeNet({'https://cdn.esempio.it/x.css': css.encode()}, dns={'metadata.esempio.it': '169.254.169.254'}):
            self.assert_refused(self.post('https://cdn.esempio.it/x.css'), 'rete_interna')

    def test_redirect_to_private_refused(self):
        routes = {'https://cdn.esempio.it/f.woff2': (302, b'', {'Location': 'https://127.0.0.1/f.woff2'})}
        with FakeNet(routes):
            self.assert_refused(self.post('https://cdn.esempio.it/f.woff2'), 'rete_interna')

    def test_oversize_refused(self):
        big = WOFF2 + b'\x00' * font_caricati.MAX_FILE_BYTES
        with FakeNet({'https://cdn.esempio.it/f.woff2': big}):
            self.assert_refused(self.post('https://cdn.esempio.it/f.woff2'), 'troppo_grande')

    def test_total_size_limit(self):
        file = WOFF2 + b'\x00' * (font_caricati.MAX_FILE_BYTES - 100)
        css = ''.join(f"@font-face{{font-family:X;font-weight:{w};src:url(https://cdn.esempio.it/{w}.woff2)}}"
                      for w in (400, 700))
        routes = {'https://cdn.esempio.it/x.css': css.encode(), 'https://cdn.esempio.it/400.woff2': file,
                  'https://cdn.esempio.it/700.woff2': file}
        with mock.patch.object(font_caricati, 'MAX_TOTAL_BYTES', font_caricati.MAX_FILE_BYTES + 10):
            with FakeNet(routes):
                self.assert_refused(self.post('https://cdn.esempio.it/x.css', 'body'), 'troppo_grande')

    def test_not_css_not_font(self):
        with FakeNet({'https://cdn.esempio.it/pagina': b'<html>ciao</html>'}):
            self.assert_refused(self.post('https://cdn.esempio.it/pagina'), 'non_font')

    @override_settings(VETRINA_FONT_DOWNLOAD_RATE='2/hour')
    def test_rate_limit(self):
        with FakeNet():
            codes = [self.post(f'https://cdn.esempio.it/{i}.woff2').status_code for i in range(3)]
        self.assertEqual(codes, [400, 400, 429])

    def test_media_served_with_font_type(self):
        with FakeNet({'https://cdn.esempio.it/x.woff2': WOFF2}):
            font = self.post('https://cdn.esempio.it/x.woff2').json()['font']
        from django.test import RequestFactory
        from django.views.static import serve
        path = FontCaricato.objects.get(pk=font['id']).files[0]['path']
        response = serve(RequestFactory().get('/media/' + path), path, document_root=self.media)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], 'font/woff2')

    def test_role_with_showcase_permission_is_enough(self):
        from api.models import AppPermission, Role
        from api.permission_registry import Perms
        role = Role.objects.create(name='Allestitori')
        role.permissions.add(AppPermission.objects.get(codename=Perms.SITE_SHOWCASE_MANAGE))
        allestitore = make_user('allestitore', 'Allestitori')
        with FakeNet({'https://cdn.esempio.it/x.woff2': WOFF2}):
            response = self.as_user(allestitore).post(self.URL, {'url': 'https://cdn.esempio.it/x.woff2', 'kind': 'heading'}, format='json')
        self.assertEqual(response.status_code, 201)


class DescriptorTests(SimpleTestCase):
    def test_head_drops_unsafe_values_from_records(self):
        # anche se un record fosse sporco, head.py non scrive niente che esca dalla regola
        desc = {'name': 'X GI1', 'family': '"X GI1", sans-serif',
                'files': [{'url': '/media/vetrina/font/a.woff2', 'weight': '400;}</style>', 'preload': True},
                          {'url': 'javascript:alert(1)', 'weight': '400'},
                          {'url': '/media/vetrina/font/b.woff2', 'weight': '400', 'unicode_range': 'U+4??'}]}
        preload, css = head.font_head(desc)
        self.assertNotIn('</style>', css)
        self.assertNotIn('javascript', css)
        self.assertIn('unicode-range: U+4??', css)
        self.assertEqual(preload, [])
