"""La vetrina già nell'``index.html`` del sito (backend/spa.py, ``client_spa``).

Senza questo, colori, testi e font dell'evento arrivano solo dopo una catena:
JavaScript → render → ``GET /api/vetrina/`` → tema → CSS del font → ``.woff2``.
Qui il server mette in ``<head>``:

- ``<style id="vetrina-tema">`` con le variabili ``--v-*`` del tema su ``:root``
  (stessi nomi e valori di ``themeToCssVars`` in client/src/vetrina/theme.ts),
  così il primo disegno ha già i colori dell'evento;
- ``<script type="application/json" id="vetrina-iniziale">`` con la risposta
  pubblica di ``/api/vetrina/`` (``services.public_payload``, la stessa cache):
  il sito la usa subito invece di aspettare la richiesta;
- per i font del tema, ``<link rel="preload">`` dei ``.woff2`` e le regole
  ``@font-face`` in linea, da un *descrittore* per titoli e testo (forma sotto,
  "descrittori dei font"). I font in bundle hanno il descrittore nella mappa
  scritta dalla build del sito (client/vetrinaFontMap.js,
  ``FRONTEND_DIST_DIR/.vite/vetrina-font.json``).

Senza mappa (sviluppo, test) niente font: colori e dati ci sono lo stesso e il
sito carica i font come prima. L'anteprima (``?anteprima=<id>``) non mette niente:
la chiede il sito con le credenziali dell'admin.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path

from django.conf import settings
from django.utils.html import escape, json_script

from . import services
from .models import EventTheme

log = logging.getLogger(__name__)

FONT_MAP_FILE = Path('.vite') / 'vetrina-font.json'
INITIAL_DATA_ID = 'vetrina-iniziale'
THEME_STYLE_ID = 'vetrina-tema'

# Gli stessi predefiniti di DEFAULT_THEME (client/src/vetrina/theme.ts).
DEFAULT_THEME = {
    'background_color': '#FFFFFF',
    'surface_color': '#FFFFFF',
    'text_color': '#111827',
    'primary_color': '#7C3AED',
    'accent_color': '#F59E0B',
    'heading_font': 'sistema',
    'body_font': 'archivo',
}

_HEX_RE = re.compile(r'^#[0-9A-Fa-f]{6}$')
_font_map_cache: dict[Path, tuple[tuple[int, int], dict | None]] = {}


# ─── mappa dei font ──────────────────────────────────────────────────────────

def font_map() -> dict | None:
    """La mappa dei font della build del sito, o None se manca o non si legge."""
    path = Path(settings.FRONTEND_DIST_DIR) / FONT_MAP_FILE
    try:
        stat = path.stat()
    except OSError:
        return None
    mtime = (stat.st_mtime_ns, stat.st_size)
    cached = _font_map_cache.get(path)
    if cached and cached[0] == mtime:
        return cached[1]
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data.get('heading'), dict) or not isinstance(data.get('body'), dict):
            raise ValueError('heading/body mancanti')
    except (OSError, ValueError, AttributeError) as exc:
        log.warning('vetrina: mappa dei font %s illeggibile: %s', path, exc)
        data = None
    _font_map_cache[path] = (mtime, data)
    return data


def _builtin_font(fonts: dict | None, kind: str, key: str | None) -> dict | None:
    """Il descrittore di un font in bundle (@fontsource), dalla mappa della build."""
    if not fonts:
        return None
    entry = fonts[kind].get(key or '')
    return entry if isinstance(entry, dict) else None


# ─── descrittori dei font ────────────────────────────────────────────────────
#
# L'iniezione non conosce le chiavi dei font: lavora su un *descrittore* per i
# titoli e uno per il testo, con questa forma (campi tutti facoltativi):
#
#     {
#       "family": "Creepster, Impact, sans-serif",   # valore di font-family (--v-*-font)
#       "name": "Creepster",                          # nome nelle @font-face generate da files
#       "files": [{"url": "/media/font/x.woff2", "weight": "400", "style": "normal",
#                  "format": "woff2", "unicode_range": "U+0000-00FF", "preload": true}],
#       "css": "@font-face {...}",                    # in alternativa a files: regole pronte
#       "preload": ["/assets/x.woff2"]                # .woff2 da precaricare (oltre a files)
#     }
#
# Fonti, in ordine: ``theme["fonts"]["heading"|"body"]`` se il payload del tema
# lo porta (font scelti dall'admin e ospitati nei media), poi la mappa della
# build per le chiavi in bundle (``heading_font``/``body_font``).

_SAFE_URL_RE = re.compile(r'^(/(?!/)|https://)[^"\'<>()\s\\]+$')
_SAFE_TOKEN_RE = re.compile(r'^[\w ,.+\-%?]*$')
_SAFE_NAME_RE = re.compile(r'^[\w .\-]+$')


def _safe_url(url) -> str | None:
    return url if isinstance(url, str) and _SAFE_URL_RE.match(url) else None


def _custom_font(theme: dict, kind: str) -> dict | None:
    custom = theme.get('fonts')
    if isinstance(custom, dict) and isinstance(custom.get(kind), dict):
        return custom[kind]
    return None


def theme_font(theme: dict, kind: str, fonts: dict | None) -> dict | None:
    """Il descrittore del font ``kind`` (``heading``/``body``) del tema, o None."""
    custom = _custom_font(theme, kind)
    if custom:
        return custom
    key = _font_key(theme, f'{kind}_font', CHOICES[kind])
    return _builtin_font(fonts, kind, key)


def _face_css(name: str, face: dict) -> str | None:
    url = _safe_url(face.get('url'))
    if not url or not _SAFE_NAME_RE.match(name):
        return None
    fmt = face.get('format') or ('woff2' if url.endswith('.woff2') else 'woff' if url.endswith('.woff') else '')
    weight = str(face.get('weight') or '400')
    style = str(face.get('style') or 'normal')
    parts = [
        f"font-family: '{name}'", f'font-style: {style}', 'font-display: swap', f'font-weight: {weight}',
        f"src: url({url})" + (f" format('{fmt}')" if fmt else ''),
    ]
    if face.get('unicode_range'):
        parts.append(f"unicode-range: {face['unicode_range']}")
    if not all(_SAFE_TOKEN_RE.match(str(x)) for x in (fmt, weight, style, face.get('unicode_range') or '')):
        return None
    return '@font-face { ' + '; '.join(parts) + '; }'


def font_head(descriptor: dict | None) -> tuple[list[str], str]:
    """Da un descrittore: gli URL da precaricare e le regole @font-face."""
    if not isinstance(descriptor, dict):
        return [], ''
    preload: list[str] = []
    rules: list[str] = []
    if isinstance(descriptor.get('css'), str) and descriptor['css']:
        rules.append(descriptor['css'].replace('</', ''))
    name = descriptor.get('name') if isinstance(descriptor.get('name'), str) else ''
    for face in descriptor.get('files') or []:
        if not isinstance(face, dict):
            continue
        rule = _face_css(name, face)
        if rule:
            rules.append(rule)
            if face.get('preload') and str(face.get('url', '')).endswith('.woff2'):
                preload.append(face['url'])
    for url in descriptor.get('preload') or []:
        if _safe_url(url):
            preload.append(url)
    return list(dict.fromkeys(preload)), '\n'.join(rules)


# ─── variabili CSS ───────────────────────────────────────────────────────────

def _color(theme: dict, key: str) -> str:
    value = theme.get(key)
    if isinstance(value, str) and _HEX_RE.match(value):
        return value.upper()
    return DEFAULT_THEME[key]


def _rgba(hex_color: str, alpha: float) -> str:
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (1, 3, 5))
    return f'rgba({r}, {g}, {b}, {alpha})'


def _media_url(url: str | None) -> str | None:
    # resolveMediaUrl del sito con la base delle API vuota (stessa origine)
    if not url:
        return None
    if re.match(r'^(https?:)?//', url) or url.startswith('data:'):
        return url
    return '/' + url.lstrip('/')


def _css_url(url: str | None) -> str:
    if not url:
        return 'none'
    # come cssUrl del sito; in più < e >, che qui stanno dentro un <style>
    safe = re.sub(r'["\\\n\r<>]', lambda m: '%{:02X}'.format(ord(m.group(0))), url)
    return f'url("{safe}")'


CHOICES = {'heading': EventTheme.HEADING_FONT_CHOICES, 'body': EventTheme.BODY_FONT_CHOICES}


def _font_key(theme: dict, key: str, choices) -> str:
    # normalizeTheme del sito: una chiave sconosciuta torna al predefinito
    value = theme.get(key)
    return value if value in {k for k, _ in choices} else DEFAULT_THEME[key]


def theme_css_vars(theme: dict | None, fonts: dict | None) -> dict[str, str]:
    """Le variabili ``--v-*`` di ``themeToCssVars`` (theme.ts) per il tema dato.

    I font (``--v-heading-font``, ``--v-body-font``) solo se c'è il descrittore
    (``theme_font``): le famiglie dei font in bundle stanno nella build del sito.
    """
    theme = dict(theme or {})
    text = _color(theme, 'text_color')
    primary = _color(theme, 'primary_color')
    accent = _color(theme, 'accent_color')
    body_key = _font_key(theme, 'body_font', CHOICES['body'])
    css = {
        '--v-bg': _color(theme, 'background_color'),
        '--v-surface': _color(theme, 'surface_color'),
        '--v-text': text,
        '--v-text-muted': _rgba(text, 0.72),
        '--v-border': _rgba(text, 0.16),
        '--v-primary': primary,
        '--v-on-primary': services.contrast_color(primary),
        '--v-accent': accent,
        '--v-on-accent': services.contrast_color(accent),
        '--v-on-surface': text,
    }
    heading = theme_font(theme, 'heading', fonts)
    body = theme_font(theme, 'body', fonts)
    if heading and isinstance(heading.get('family'), str):
        css['--v-heading-font'] = heading['family'].replace(';', '')
    if body and isinstance(body.get('family'), str):
        css['--v-body-font'] = body['family'].replace(';', '')
    # numeri tabellari solo con Archivo in bundle: non con un font scaricato
    archivo = body_key == DEFAULT_THEME['body_font'] and not _custom_font(theme, 'body')
    css['--v-body-numeric'] = 'tabular-nums' if archivo else 'normal'
    css['--v-bg-image'] = _css_url(_media_url(theme.get('background_image')))
    css['--v-hero-image'] = _css_url(_media_url(theme.get('hero_image')))
    return css


def _safe_css(value: str) -> str:
    # i valori vengono da colori validati e dalla build: per sicurezza niente
    # che chiuda il blocco o il tag
    return re.sub(r'[<>{}]', '', value)


# ─── tag ─────────────────────────────────────────────────────────────────────

def head_tags(payload: dict | None = None, fonts: dict | None | bool = True) -> str:
    """I tag per ``<head>``: dati iniziali, tema e font dell'evento in vetrina.

    Senza evento in vetrina solo i dati iniziali (``event: null``): il sito
    mostra subito la pagina neutra senza aspettare la richiesta. ``fonts``: la
    mappa dei font in bundle (predefinita quella della build).
    """
    if payload is None:
        payload = services.public_payload()
    tags = [json_script(payload, INITIAL_DATA_ID)]
    if not payload.get('event'):
        return '\n  '.join(tags)

    theme = payload.get('theme') or {}
    if fonts is True:
        fonts = font_map()
    variables = theme_css_vars(theme, fonts)
    root = ';'.join(f'{name}:{_safe_css(value)}' for name, value in variables.items())
    # Lo sfondo anche sulla radice: prima del JavaScript la pagina è vuota e,
    # senza, sarebbe bianca. Il sito toglie questo blocco quando applica il tema.
    style = f':root{{{root}}}\nhtml{{background-color:{variables["--v-bg"]}}}'

    faces = []
    for kind in ('heading', 'body'):
        preload, css = font_head(theme_font(theme, kind, fonts))
        tags += [f'<link rel="preload" as="font" type="font/woff2" crossorigin href="{escape(url)}" />' for url in preload]
        if css:
            faces.append(css)
    if faces:
        style += '\n' + '\n'.join(faces)
    tags.append(f'<style id="{THEME_STYLE_ID}">{style}</style>')
    return '\n  '.join(tags)
