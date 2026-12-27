"""Catalogo di Google Fonts per il pannello e scaricamento di una famiglia.

Il catalogo viene, in ordine:

1. dalla **Google Fonts Developer API** (``/webfonts/v1/webfonts``) se c'è la
   chiave ``GOOGLE_FONTS_API_KEY`` (facoltativa);
2. altrimenti dai metadati pubblici che usa fonts.google.com
   (``https://fonts.google.com/metadata/fonts``).

Si tiene in cache sul server (``GOOGLE_FONTS_CACHE_SECONDS``, 24 ore) in una
forma ridotta (famiglia, categoria, pesi, asse ``wght``, popolarità). Solo
famiglie open source con il sottoinsieme latin.

Scelta una famiglia, il server chiede a ``fonts.googleapis.com/css2`` il CSS dei
pesi che servono (titoli: uno; testo: 400 e 700, o l'intervallo del font
variabile), tiene solo latin e latin-ext e scarica i file nei media
(``font_caricati.save_font``). I visitatori non contattano mai Google.
"""
from __future__ import annotations

import json
import logging
import re
from urllib.parse import quote, urlencode, urlsplit

from django.conf import settings
from django.core.cache import cache

from . import font_caricati, rete
from .models import FontCaricato

log = logging.getLogger(__name__)

METADATA_URL = 'https://fonts.google.com/metadata/fonts'
API_URL = 'https://www.googleapis.com/webfonts/v1/webfonts'
CSS2_URL = 'https://fonts.googleapis.com/css2'
CACHE_KEY = 'vetrina:google-fonts:catalogo:v1'
ERROR_CACHE_KEY = 'vetrina:google-fonts:errore'
ERROR_CACHE_SECONDS = 300
MAX_CATALOG_BYTES = 12 * 1024 * 1024
LICENSE = 'Open source (Google Fonts: SIL OFL 1.1 o Apache 2.0)'

CATEGORIES = [
    ('display', 'Display e horror'),
    ('serif', 'Serif'),
    ('sans-serif', 'Sans serif'),
    ('handwriting', 'Scritto a mano'),
    ('monospace', 'Monospazio'),
]
_CATEGORY_MAP = {
    'display': 'display', 'serif': 'serif', 'sans serif': 'sans-serif', 'sans-serif': 'sans-serif',
    'handwriting': 'handwriting', 'monospace': 'monospace',
}


class CatalogError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def cache_seconds() -> int:
    return int(getattr(settings, 'GOOGLE_FONTS_CACHE_SECONDS', 24 * 3600))


def api_key() -> str:
    return (getattr(settings, 'GOOGLE_FONTS_API_KEY', '') or '').strip()


# ─── normalizzazione ─────────────────────────────────────────────────────────

def _category(value) -> str:
    return _CATEGORY_MAP.get(str(value or '').strip().lower(), 'display')


def _entry(family, category, weights, italic, wght, popularity) -> dict | None:
    if not isinstance(family, str) or not font_caricati._FAMILY_RE.match(family):
        return None
    weights = sorted({w for w in weights if isinstance(w, int) and 1 <= w <= 1000})
    if not weights and not wght:
        return None
    return {
        'family': family, 'category': _category(category), 'weights': weights, 'italic': bool(italic),
        'wght': wght, 'popularity': popularity,
    }


def normalize_metadata(data: dict) -> list[dict]:
    """Dai metadati di fonts.google.com (``familyMetadataList``)."""
    out = []
    for i, item in enumerate(data.get('familyMetadataList') or []):
        if not isinstance(item, dict):
            continue
        if 'latin' not in (item.get('subsets') or []):
            continue
        if item.get('isOpenSource') is False or item.get('isBrandFont'):
            continue
        styles = [str(k) for k in (item.get('fonts') or {})]
        weights = [int(s) for s in styles if s.isdigit()]
        wght = None
        for axis in item.get('axes') or []:
            if isinstance(axis, dict) and axis.get('tag') == 'wght':
                try:
                    wght = [int(axis['min']), int(axis['max'])]
                except (KeyError, TypeError, ValueError):
                    wght = None
        popularity = item.get('popularity') if isinstance(item.get('popularity'), int) else 100000 + i
        entry = _entry(item.get('family'), item.get('category'), weights, any(s.endswith('i') for s in styles),
                       wght, popularity)
        if entry:
            out.append(entry)
    out.sort(key=lambda e: (e['popularity'], e['family']))
    return out


def normalize_api(data: dict) -> list[dict]:
    """Dalla Developer API (``items``, già in ordine di popolarità)."""
    out = []
    for i, item in enumerate(data.get('items') or []):
        if not isinstance(item, dict) or 'latin' not in (item.get('subsets') or []):
            continue
        variants = [str(v) for v in item.get('variants') or []]
        weights = []
        for v in variants:
            if v in ('regular', 'italic'):
                weights.append(400)
            elif v.isdigit():
                weights.append(int(v))
            elif v.endswith('italic') and v[:-6].isdigit():
                weights.append(int(v[:-6]))
        wght = None
        for axis in item.get('axes') or []:
            if isinstance(axis, dict) and axis.get('tag') == 'wght':
                try:
                    wght = [int(axis['start']), int(axis['end'])]
                except (KeyError, TypeError, ValueError):
                    wght = None
        # i pesi solo-corsivo non contano tra quelli normali
        normal = [int(v) if v.isdigit() else 400 for v in variants if v == 'regular' or v.isdigit()]
        entry = _entry(item.get('family'), item.get('category'), normal or weights,
                       any('italic' in v for v in variants), wght, i)
        if entry:
            out.append(entry)
    return out


# ─── catalogo ────────────────────────────────────────────────────────────────

def _fetch_catalog() -> tuple[list[dict], str]:
    key = api_key()
    if key:
        url = f'{API_URL}?{urlencode({"key": key, "sort": "popularity", "capability": "VF"})}'
        got = rete.fetch(url, MAX_CATALOG_BYTES, accept='application/json')
        return normalize_api(_json(got.body)), 'api'
    got = rete.fetch(METADATA_URL, MAX_CATALOG_BYTES, accept='application/json')
    return normalize_metadata(_json(got.body)), 'metadata'


def _json(body: bytes) -> dict:
    text = body.decode('utf-8', errors='replace').lstrip()
    if text.startswith(")]}'"):
        text = text[4:]
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError('JSON inatteso')
    return data


def catalog() -> dict:
    """``{"fonts": [...], "source": "api"|"metadata"}`` dalla cache o da Google."""
    data = cache.get(CACHE_KEY)
    if data:
        return data
    if cache.get(ERROR_CACHE_KEY):
        raise CatalogError('Il catalogo di Google Fonts non risponde: riprova fra qualche minuto.')
    try:
        fonts, source = _fetch_catalog()
        if not fonts:
            raise ValueError('catalogo vuoto')
    except (rete.FetchError, ValueError) as exc:
        log.warning('vetrina: catalogo Google Fonts non scaricato: %s', exc)
        cache.set(ERROR_CACHE_KEY, 1, ERROR_CACHE_SECONDS)
        raise CatalogError('Il catalogo di Google Fonts non risponde: riprova fra qualche minuto.')
    data = {'fonts': fonts, 'source': source}
    cache.set(CACHE_KEY, data, cache_seconds())
    return data


def _norm(text: str) -> str:
    return re.sub(r'\s+', ' ', text or '').strip().lower()


def search(q: str = '', category: str = '', page: int = 1, per_page: int = 24) -> dict:
    data = catalog()
    fonts = data['fonts']
    q = _norm(q)[:80]
    if q:
        starts = [f for f in fonts if _norm(f['family']).startswith(q)]
        contains = [f for f in fonts if q in _norm(f['family']) and f not in starts]
        fonts = starts + contains
    if category in {c for c, _ in CATEGORIES}:
        fonts = [f for f in fonts if f['category'] == category]
    per_page = max(1, min(per_page, 50))
    total = len(fonts)
    pages = max(1, -(-total // per_page))
    page = max(1, min(page, pages))
    rows = fonts[(page - 1) * per_page: page * per_page]
    return {
        'risultati': [{**f, 'license': LICENSE} for f in rows],
        'totale': total, 'pagina': page, 'pagine': pages, 'per_pagina': per_page,
        'fonte': data['source'],
        'categorie': [{'value': v, 'label': label} for v, label in CATEGORIES],
    }


def find(family: str) -> dict | None:
    wanted = _norm(family)
    return next((f for f in catalog()['fonts'] if _norm(f['family']) == wanted), None)


def category_of(family: str) -> str:
    try:
        entry = find(family)
    except CatalogError:
        return ''
    return entry['category'] if entry else ''


# ─── CSS di una famiglia ─────────────────────────────────────────────────────

def is_google_css_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return parts.scheme == 'https' and parts.hostname == 'fonts.googleapis.com' and parts.path in ('/css', '/css2')


def axis_spec(entry: dict, kind: str) -> str:
    """Il pezzo ``:wght@...`` di css2 per i pesi che servono."""
    weights = entry.get('weights') or []
    wght = entry.get('wght')
    if kind == 'heading':
        if 400 in weights or (wght and wght[0] <= 400 <= wght[1]):
            weight = 400
        elif 700 in weights:
            weight = 700
        elif weights:
            weight = min(weights, key=lambda w: abs(w - 400))
        else:
            weight = max(wght[0], min(400, wght[1]))
        return f':wght@{weight}'
    if wght and wght[0] < wght[1]:
        lo, hi = max(wght[0], 400), min(wght[1], 700)
        if lo < hi:
            return f':wght@{lo}..{hi}'
        return f':wght@{lo}'
    chosen = []
    for target in (400, 700):
        if weights:
            best = min(weights, key=lambda w: abs(w - target))
            if best not in chosen:
                chosen.append(best)
    return ':wght@' + ';'.join(str(w) for w in sorted(chosen)) if chosen else ''


def css2_url(entry: dict, kind: str) -> str:
    family = quote(entry['family'], safe='').replace('%20', '+')
    return f'{CSS2_URL}?family={family}{axis_spec(entry, kind)}&display=swap'


def download_family(family: str, kind: str, user=None) -> FontCaricato:
    """Scarica una famiglia del catalogo nei media; FontError o CatalogError."""
    entry = find(family)
    if entry is None:
        raise font_caricati.FontError('Questa famiglia non è nel catalogo di Google Fonts.', 'sconosciuto')
    url = css2_url(entry, kind)
    existing = font_caricati._existing(url, kind)
    if existing:
        return existing
    try:
        got = rete.fetch(url, font_caricati.MAX_CSS_BYTES, accept='text/css,*/*;q=0.1')
    except rete.FetchError as exc:
        raise font_caricati.FontError(f'Google Fonts non ha risposto: {exc.message}', exc.code)
    css = got.body.decode('utf-8', errors='replace')
    faces = font_caricati.select_faces(font_caricati.parse_css(css, got.url), kind, family=entry['family'])
    return font_caricati.save_font(
        faces=faces, kind=kind, source=FontCaricato.SOURCE_GOOGLE, family=entry['family'], source_url=url,
        category=entry['category'], license=LICENSE, user=user,
    )
