"""Font della vetrina scaricati dal server: da Google Fonts o da un indirizzo.

Il server scarica i file **una volta** e li mette nei media
(``vetrina/font/<cartella>/``): il sito pubblico li serve da sé e i visitatori
non contattano mai Google né l'indirizzo di partenza. Il descrittore
(``descriptor``) è quello che ``head.py`` e il sito usano per ``@font-face``,
preload e ``font-family``.

Del CSS di partenza si leggono solo le regole ``@font-face``, e di quelle solo
``font-family``, ``font-weight``, ``font-style``, ``unicode-range`` e gli
``url(...)`` di ``src``, ognuno controllato. Tutto il resto si butta; il CSS non
si salva e non si serve mai così com'è. Ogni file deve essere davvero un font
(primi byte di woff2, woff, ttf o otf).
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from urllib.parse import unquote, urljoin, urlsplit

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction

from . import rete
from .models import FontCaricato

MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_BYTES = 6 * 1024 * 1024
MAX_CSS_BYTES = 512 * 1024
MAX_FILES = 8
MAX_RULES = 300
MEDIA_DIR = 'vetrina/font'
GOOGLE_SUBSETS = ('latin', 'latin-ext')
FONT_ACCEPT = 'font/woff2,font/woff,font/ttf,font/otf,application/font-woff2;q=0.9,*/*;q=0.5'

SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif'
FALLBACKS = {
    'display': f'Impact, {SANS}',
    'serif': 'Georgia, "Times New Roman", serif',
    'handwriting': f'"Comic Sans MS", {SANS}',
    'monospace': '"Courier New", monospace',
    'sans-serif': SANS,
}

MAGIC = {
    b'wOF2': 'woff2',
    b'wOFF': 'woff',
    b'\x00\x01\x00\x00': 'truetype',
    b'true': 'truetype',
    b'OTTO': 'opentype',
}
EXTENSIONS = {'woff2': 'woff2', 'woff': 'woff', 'truetype': 'ttf', 'opentype': 'otf'}
FORMAT_ORDER = ('woff2', 'woff', 'truetype', 'opentype')


class FontError(Exception):
    """Font rifiutato o non scaricato; ``message`` è per l'admin."""

    def __init__(self, message: str, code: str = 'font'):
        super().__init__(message)
        self.message = message
        self.code = code


def font_format(data: bytes) -> str | None:
    """``woff2``/``woff``/``truetype``/``opentype`` dai primi byte, o None."""
    return MAGIC.get(data[:4])


# ─── CSS ─────────────────────────────────────────────────────────────────────

@dataclass
class Face:
    family: str
    url: str
    format: str = ''
    weight: str = '400'
    style: str = 'normal'
    unicode_range: str = ''
    subset: str = ''
    weights: tuple[int, int] = field(default=(400, 400))


_RULE_RE = re.compile(r'(?:/\*\s*([\w-]{1,30})\s*\*/\s*)?@font-face\s*\{([^{}]{0,8000})\}', re.IGNORECASE)
_COMMENT_RE = re.compile(r'/\*.*?\*/', re.DOTALL)
_DECL_RE = re.compile(r'(?:^|;)\s*(font-family|font-weight|font-style|unicode-range)\s*:\s*([^;]{1,2000})', re.IGNORECASE)
_SRC_URL_RE = re.compile(
    r'url\(\s*([\'"]?)([^\'")\s]{1,2048})\1\s*\)(?:\s*format\(\s*[\'"]?([\w-]{1,20})[\'"]?\s*\))?', re.IGNORECASE,
)
_SRC_RE = re.compile(r'(?:^|;)\s*src\s*:', re.IGNORECASE)
_RANGE_ITEM_RE = re.compile(r'^[Uu]\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?$')
_FAMILY_RE = re.compile(r'^[\w .\-]{1,80}$', re.UNICODE)
FORMAT_ALIASES = {'woff2': 'woff2', 'woff': 'woff', 'truetype': 'truetype', 'ttf': 'truetype',
                  'opentype': 'opentype', 'otf': 'opentype'}


def _clean_family(value: str) -> str | None:
    name = value.strip().split(',', 1)[0].strip().strip('\'"').strip()
    name = re.sub(r'\s+', ' ', name)
    return name if _FAMILY_RE.match(name) else None


def _weights(value: str) -> tuple[str, tuple[int, int]] | None:
    value = value.strip().lower()
    value = {'normal': '400', 'bold': '700'}.get(value, value)
    m = re.match(r'^(\d{1,3})(?:\s+(\d{1,3}))?$', value)
    if not m:
        return None
    lo = int(m.group(1))
    hi = int(m.group(2) or lo)
    if not (1 <= lo <= hi <= 1000):
        return None
    return (f'{lo}' if lo == hi else f'{lo} {hi}'), (lo, hi)


def _unicode_range(value: str) -> str:
    items = [x.strip() for x in value.split(',') if x.strip()]
    if items and len(items) <= 200 and all(_RANGE_ITEM_RE.match(x) for x in items):
        return ', '.join('U+' + x[2:].upper() for x in items)
    return ''


def _ext_format(url: str) -> str:
    suffix = PurePosixPath(urlsplit(url).path).suffix.lower().lstrip('.')
    return FORMAT_ALIASES.get(suffix, '')


def parse_css(css: str, base_url: str) -> list[Face]:
    """Le ``@font-face`` di ``css``, coi soli campi ammessi e URL assoluti."""
    faces: list[Face] = []
    for match in list(_RULE_RE.finditer(css))[:MAX_RULES]:
        subset = (match.group(1) or '').lower()
        body = _COMMENT_RE.sub('', match.group(2))
        decls = {k.lower(): v.strip() for k, v in _DECL_RE.findall(body)}
        family = _clean_family(decls.get('font-family', ''))
        if not family:
            continue
        src = _SRC_RE.search(body)
        if not src:
            continue
        candidates = []
        for _, url, fmt in _SRC_URL_RE.findall(body[src.end():]):
            if url.lower().startswith('data:'):
                continue
            absolute = urljoin(base_url, url)
            if urlsplit(absolute).scheme != 'https':
                continue
            fmt = FORMAT_ALIASES.get((fmt or '').lower()) or _ext_format(absolute)
            if fmt:
                candidates.append((FORMAT_ORDER.index(fmt), absolute, fmt))
        if not candidates:
            continue
        _, url, fmt = min(candidates)
        weight = _weights(decls.get('font-weight', '400')) or ('400', (400, 400))
        style = decls.get('font-style', 'normal').lower()
        style = 'italic' if style.startswith(('italic', 'oblique')) else 'normal'
        faces.append(Face(
            family=family, url=url, format=fmt, weight=weight[0], weights=weight[1], style=style,
            unicode_range=_unicode_range(decls.get('unicode-range', '')), subset=subset,
        ))
    return faces


def _covers(face: Face, target: int) -> bool:
    return face.weights[0] <= target <= face.weights[1]


def _distance(face: Face, target: int) -> int:
    lo, hi = face.weights
    return 0 if lo <= target <= hi else min(abs(lo - target), abs(hi - target))


def _pick_weight(faces: list[Face], kind: str) -> list[tuple[int, int]]:
    """I pesi (come intervalli delle facce) da tenere: 1 per i titoli, 400 e 700 per il testo."""
    ranges = list(dict.fromkeys(f.weights for f in faces))
    if not ranges:
        return []
    if kind == 'heading':
        # il regolare; se manca il grassetto; se manca anche quello il più vicino a 400
        for target in (400, 700):
            hit = [r for r in ranges if r[0] <= target <= r[1]]
            if hit:
                return [hit[0]]
        return [min(ranges, key=lambda r: min(abs(r[0] - 400), abs(r[1] - 400)))]
    chosen = []
    for target in (400, 700):
        best = min(ranges, key=lambda r: (0 if r[0] <= target <= r[1] else min(abs(r[0] - target), abs(r[1] - target))))
        if best not in chosen:
            chosen.append(best)
    return chosen


def select_faces(faces: list[Face], kind: str, family: str | None = None) -> list[Face]:
    """Le facce da scaricare: una famiglia, stile normale, i pesi che servono,
    solo latin e latin-ext se il CSS dice i sottoinsiemi (come Google)."""
    if family:
        faces = [f for f in faces if f.family.lower() == family.lower()] or faces
    if not faces:
        return []
    first = faces[0].family
    faces = [f for f in faces if f.family == first]
    if any(f.subset for f in faces):
        faces = [f for f in faces if f.subset in GOOGLE_SUBSETS]
    normal = [f for f in faces if f.style == 'normal']
    faces = normal or faces
    keep = set(_pick_weight(faces, kind))
    faces = [f for f in faces if f.weights in keep]
    # latin prima: è quello da precaricare
    faces.sort(key=lambda f: (f.weights, 0 if f.subset in ('latin', '') else 1))
    return faces[:MAX_FILES]


# ─── download e salvataggio ──────────────────────────────────────────────────

def _download_faces(faces: list[Face]) -> dict[str, tuple[bytes, str]]:
    """``{url: (byte, formato vero)}`` per ogni URL diverso; FontError ai limiti."""
    out: dict[str, tuple[bytes, str]] = {}
    total = 0
    for face in faces:
        if face.url in out:
            continue
        try:
            got = rete.fetch(face.url, MAX_FILE_BYTES, accept=FONT_ACCEPT)
        except rete.FetchError as exc:
            raise FontError(f'File del font non scaricato: {exc.message}', exc.code)
        fmt = font_format(got.body)
        if not fmt:
            raise FontError('Il file scaricato non è un font (woff2, woff, ttf o otf).', 'non_font')
        total += len(got.body)
        if total > MAX_TOTAL_BYTES:
            raise FontError(f'Font troppo grande (massimo {MAX_TOTAL_BYTES // (1024 * 1024)} MB in tutto).', 'troppo_grande')
        out[face.url] = (got.body, fmt)
    return out


def _css_name(family: str, key: str) -> str:
    # nome unico nelle @font-face: niente scontri con font installati sul
    # dispositivo o con quelli in bundle
    return f'{family[:80]} GI{key[:6]}'


def _store(faces: list[Face], downloaded: dict[str, tuple[bytes, str]], folder: str) -> list[dict]:
    files = []
    saved: dict[str, str] = {}
    for i, face in enumerate(faces):
        data, fmt = downloaded[face.url]
        if face.url not in saved:
            weight = face.weight.replace(' ', '-')
            name = f'{folder}/{i:02d}-{face.subset or "font"}-{weight}-{face.style}.{EXTENSIONS[fmt]}'
            saved[face.url] = default_storage.save(name, ContentFile(data))
        files.append({
            'path': saved[face.url], 'weight': face.weight, 'style': face.style, 'format': fmt,
            'unicode_range': face.unicode_range, 'subset': face.subset,
        })
    return files


def save_font(*, faces: list[Face], kind: str, source: str, family: str, source_url: str,
              category: str = '', license: str = '', user=None) -> FontCaricato:
    """Scarica le facce scelte e crea il ``FontCaricato`` (o rende quello che c'è già)."""
    if kind not in ('heading', 'body'):
        raise FontError('Uso del font non valido.', 'uso')
    existing = _existing(source_url, kind)
    if existing:
        return existing
    if not faces:
        raise FontError('Nessun font utilizzabile trovato a quell\'indirizzo.', 'nessun_font')
    downloaded = _download_faces(faces)
    key = hashlib.sha256(f'{source}|{kind}|{source_url}'.encode()).hexdigest()[:16]
    folder = f'{MEDIA_DIR}/{key}'
    with transaction.atomic():
        files = _store(faces, downloaded, folder)
        return FontCaricato.objects.create(
            source=source, kind=kind, family=family[:100], css_name=_css_name(family, key),
            category=category if category in FALLBACKS else '', license=license[:120],
            source_url=source_url, files=files, size=sum(len(d) for d, _ in downloaded.values()), created_by=user,
        )


def _existing(source_url: str, kind: str) -> FontCaricato | None:
    for font in FontCaricato.objects.filter(source_url=source_url, kind=kind).order_by('-pk'):
        if font.files and all(default_storage.exists(f['path']) for f in font.files):
            return font
    return None


# ─── da un indirizzo ─────────────────────────────────────────────────────────

def _family_from_url(url: str) -> str:
    stem = PurePosixPath(unquote(urlsplit(url).path)).stem
    stem = re.sub(r'[-_]+', ' ', stem)
    stem = re.sub(r'(?i)\b(regular|webfont|latin|subset)\b', '', stem)
    stem = re.sub(r'[^\w .-]', '', stem, flags=re.UNICODE)
    stem = re.sub(r'\s+', ' ', stem).strip()
    return stem[:60] or 'Font'


def from_url(url: str, kind: str, user=None, family: str | None = None) -> FontCaricato:
    """Un CSS con ``@font-face`` (anche di Google Fonts) o un file di font diretto."""
    from . import google_fonts

    url = (url or '').strip()
    try:
        rete.check_url(url)
        existing = _existing(url, kind)
        if existing:
            return existing
        got = rete.fetch(url, MAX_FILE_BYTES, accept='text/css,font/woff2,font/woff,*/*;q=0.5')
    except rete.FetchError as exc:
        raise FontError(exc.message, exc.code)
    is_google = google_fonts.is_google_css_url(got.url) or google_fonts.is_google_css_url(url)
    source = FontCaricato.SOURCE_GOOGLE if is_google else FontCaricato.SOURCE_URL
    license = google_fonts.LICENSE if is_google else ''
    clean_family = _clean_family(family) if family else None

    fmt = font_format(got.body)
    if fmt:
        name = clean_family or _family_from_url(got.url)
        face = Face(family=name, url=got.url, format=fmt, weight='400', weights=(400, 400))
        # già scaricato: niente seconda richiesta
        _seed = {got.url: (got.body, fmt)}
        return _save_direct(face, _seed, kind, name, url, user)

    if len(got.body) > MAX_CSS_BYTES:
        raise FontError('CSS troppo grande.', 'troppo_grande')
    try:
        css = got.body.decode('utf-8')
    except UnicodeDecodeError:
        css = got.body.decode('latin-1')
    if '@font-face' not in css.lower():
        raise FontError(
            'A quell\'indirizzo non c\'è né un CSS con @font-face né un file di font (woff2, woff, ttf, otf).',
            'non_font',
        )
    faces = select_faces(parse_css(css, got.url), kind)
    if not faces:
        raise FontError('Nel CSS non c\'è nessun @font-face utilizzabile (servono file https).', 'nessun_font')
    name = clean_family or faces[0].family
    category = google_fonts.category_of(faces[0].family) if is_google else ''
    return save_font(faces=faces, kind=kind, source=source, family=name, source_url=url,
                     category=category, license=license, user=user)


def _save_direct(face: Face, downloaded, kind, family, source_url, user) -> FontCaricato:
    key = hashlib.sha256(f'{FontCaricato.SOURCE_URL}|{kind}|{source_url}'.encode()).hexdigest()[:16]
    with transaction.atomic():
        files = _store([face], downloaded, f'{MEDIA_DIR}/{key}')
        return FontCaricato.objects.create(
            source=FontCaricato.SOURCE_URL, kind=kind, family=family[:100], css_name=_css_name(family, key),
            source_url=source_url, files=files, size=len(downloaded[face.url][0]), created_by=user,
        )


# ─── descrittore ─────────────────────────────────────────────────────────────

def descriptor(font: FontCaricato | None) -> dict | None:
    """Il descrittore di ``head.py`` (``{family, name, files, ...}``) con gli URL dei media."""
    if font is None or not font.files:
        return None
    fallback = FALLBACKS.get(font.category) or (FALLBACKS['sans-serif'] if font.kind == 'body' else FALLBACKS['display'])
    files = []
    preloaded = 0
    for f in font.files:
        url = default_storage.url(f['path'])
        preload = f.get('format') == 'woff2' and f.get('subset') in ('latin', '') and preloaded < 2
        if preload:
            preloaded += 1
        files.append({
            'url': url, 'weight': f.get('weight') or '400', 'style': f.get('style') or 'normal',
            'format': f.get('format') or '', 'unicode_range': f.get('unicode_range') or '', 'preload': preload,
        })
    # stesso file per più pesi (font variabili): una sola richiesta di preload
    seen = set()
    for f in files:
        if f['preload'] and f['url'] in seen:
            f['preload'] = False
        seen.add(f['url'])
    return {
        'family': f'"{font.css_name}", {fallback}',
        'name': font.css_name,
        'label': font.family,
        'source': font.source,
        'license': font.license,
        'files': files,
    }


def summary(font: FontCaricato | None) -> dict | None:
    """Il font per il pannello: chi è, da dove viene, e il descrittore per l'anteprima."""
    if font is None:
        return None
    return {
        'id': font.pk, 'family': font.family, 'source': font.source, 'kind': font.kind,
        'category': font.category, 'license': font.license, 'source_url': font.source_url,
        'size': font.size, 'descriptor': descriptor(font),
    }
