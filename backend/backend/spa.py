"""Le due SPA servite da Django, l'healthcheck e le anteprime social.

Un solo container, una sola origine:

- ``/``           sito pubblico (``client``), build Vite in ``FRONTEND_DIST_DIR``
- ``/gestione/``  pannello organizzatore (``admin``), build in ``FRONTEND_DIST_DIR/gestione``
- ``/api/``       API DRF, ``/admin/`` admin Django, ``/media/`` upload

I file con hash (``assets/...``) li serve WhiteNoise prima che la richiesta
arrivi qui. Queste view rispondono a tutto il resto con l'``index.html`` della
SPA giusta, così ricaricare una qualsiasi route funziona.

I crawler dei social non eseguono JavaScript: titolo, description e tag Open
Graph/Twitter vanno scritti nell'HTML servito. ``page_meta`` li calcola per la
home (l'evento in vetrina), la pagina evento (``/event/<id>``), ``/giochi/`` e un default per il resto.

Ogni pagina del sito ha anche tema, dati e font dell'evento in vetrina già in
``<head>`` (``showcase_head``, vetrina/head.py): niente attesa del JavaScript per i colori.
"""
from __future__ import annotations

import logging
import re
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.http import Http404, HttpResponse, JsonResponse
from django.utils.html import escape, strip_tags
from django.utils.text import Truncator

log = logging.getLogger(__name__)

MONTHS_IT = [
    "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno",
    "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre",
]
NOINDEX_PREFIXES = (
    "/login", "/register", "/profile", "/onboarding", "/logout",
    "/setup-account", "/password-dimenticata", "/reimposta-password",
)
EVENT_RE = re.compile(r"^/event/(\d+)/?$")
GAMES_RE = re.compile(r"^/giochi(?:/.*)?$")

_index_cache: dict[Path, tuple[float, str]] = {}
_widget_warned = False


# ─── healthcheck ─────────────────────────────────────────────────────────────

def health(request):
    """200 quando l'app può servire traffico: DB raggiungibile e build presenti."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception as exc:  # noqa: BLE001
        log.error("health: database non raggiungibile: %s", exc)
        return JsonResponse({"status": "error", "detail": "database"}, status=503)
    if getattr(settings, "IS_PRODUCTION", False):
        missing = [p for p in (_client_index_path(), _admin_index_path()) if not p.is_file()]
        if missing:
            log.error("health: build del frontend mancanti: %s", ", ".join(map(str, missing)))
            return JsonResponse({"status": "error", "detail": "frontend"}, status=503)
    return JsonResponse({"status": "ok", "version": settings.APP_VERSION})


def robots_txt(request):
    lines = [
        "User-agent: *",
        "Disallow: /gestione/",
        "Disallow: /admin/",
        "Disallow: /api/",
        "",
    ]
    return HttpResponse("\n".join(lines), content_type="text/plain; charset=utf-8")


# ─── index.html ──────────────────────────────────────────────────────────────

def _client_index_path() -> Path:
    return Path(settings.FRONTEND_DIST_DIR) / "index.html"


def _admin_index_path() -> Path:
    return Path(settings.FRONTEND_DIST_DIR) / settings.ADMIN_SPA_PREFIX / "index.html"


def _read_index(path: Path) -> str | None:
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    cached = _index_cache.get(path)
    if cached and cached[0] == mtime:
        return cached[1]
    html = path.read_text(encoding="utf-8")
    _index_cache[path] = (mtime, html)
    return html


def _looks_like_file(path: str) -> bool:
    # /assets/x.js mancante deve dare 404, non l'HTML della SPA.
    last = path.rstrip("/").rsplit("/", 1)[-1]
    return "." in last


def _html_response(html: str, status: int = 200) -> HttpResponse:
    response = HttpResponse(html, content_type="text/html; charset=utf-8", status=status)
    response["Cache-Control"] = "no-cache"
    return response


def _missing_build(kind: str) -> HttpResponse:
    if settings.DEBUG:
        hint = (
            "<p>Build del frontend assente. In sviluppo usa i server Vite: "
            "sito su <a href='http://localhost:3001/'>localhost:3001</a>, pannello su "
            "<a href='http://localhost:3000/gestione/'>localhost:3000/gestione/</a>. "
            "API su questo server.</p>"
        )
        return _html_response(f"<!doctype html><title>GetInvolved</title>{hint}")
    log.error("Build %s mancante in %s", kind, settings.FRONTEND_DIST_DIR)
    return _html_response("<!doctype html><title>Servizio non disponibile</title>", status=503)


# ─── meta ────────────────────────────────────────────────────────────────────

def _base_url(request) -> str:
    return settings.SITE_URL or request.build_absolute_uri("/").rstrip("/")


def _absolute(base: str, url: str) -> str:
    if not url:
        return ""
    if url.startswith(("http://", "https://")):
        return url
    return f"{base}/{url.lstrip('/')}"


def _event_date(event) -> str:
    if not event.date:
        return ""
    return f"{event.date.day} {MONTHS_IT[event.date.month - 1]} {event.date.year}"


def _event_meta(meta: dict, event, base: str, site: str) -> dict:
    """Titolo, description e immagine di un evento: per ``/event/<id>`` e per la home."""
    from vetrina.services import og_image_field

    when_where = " · ".join(x for x in (_event_date(event), event.location) if x)
    text = " ".join(strip_tags(event.description or "").split())
    description = ". ".join(x for x in (when_where, text) if x) or settings.SITE_DESCRIPTION
    image = og_image_field(event)
    meta.update(
        title=f"{event.title} · {site}",
        description=Truncator(description).chars(200),
        image=_absolute(base, image.url) if image else meta["image"],
    )
    return meta


def page_meta(request) -> dict:
    """Titolo, description, immagine e URL canonico della pagina richiesta."""
    path = request.path
    base = _base_url(request)
    site = settings.SITE_NAME
    meta = {
        "title": site,
        "description": settings.SITE_DESCRIPTION,
        "image": _absolute(base, settings.SITE_OG_IMAGE),
        "url": f"{base}{path}",
        "type": "website",
        "site_name": site,
        "noindex": path.startswith(NOINDEX_PREFIXES) or request.GET.get("preview") == "true",
    }
    if path == "/":
        # La home è la pagina dell'evento in vetrina (vetrina.SiteSettings).
        # L'anteprima di un altro allestimento (?anteprima=<id>) non si indicizza
        # e tiene i meta di default: niente fuga di eventi non ancora annunciati.
        if request.GET.get("anteprima"):
            meta["noindex"] = True
            return meta
        from vetrina.services import showcase_event

        event = showcase_event()
        return _event_meta(meta, event, base, site) if event else meta

    match = EVENT_RE.match(path)
    if match:
        from api.models import Event

        event = (
            Event.objects.filter(pk=int(match.group(1)), status__in=("PUBLISHED", "CONCLUDED"))
            .select_related("theme")
            .first()
        )
        if event is None:
            return meta
        return _event_meta(meta, event, base, site)

    if GAMES_RE.match(path):
        meta.update(
            title=f"Giochi · {site}",
            description=f"I giochi e le classifiche di {site}: gioca, sfida gli amici e scala la classifica.",
        )
    return meta


def meta_tags(meta: dict) -> str:
    title = escape(meta["title"])
    description = escape(meta["description"])
    url = escape(meta["url"])
    tags = [
        f"<title>{title}</title>",
        f'<meta name="description" content="{description}" />',
        f'<link rel="canonical" href="{url}" />',
        f'<meta property="og:type" content="{escape(meta["type"])}" />',
        f'<meta property="og:site_name" content="{escape(meta["site_name"])}" />',
        '<meta property="og:locale" content="it_IT" />',
        f'<meta property="og:title" content="{title}" />',
        f'<meta property="og:description" content="{description}" />',
        f'<meta property="og:url" content="{url}" />',
        f'<meta name="twitter:card" content="{"summary_large_image" if meta["image"] else "summary"}" />',
        f'<meta name="twitter:title" content="{title}" />',
        f'<meta name="twitter:description" content="{description}" />',
    ]
    if meta["image"]:
        image = escape(meta["image"])
        tags += [
            f'<meta property="og:image" content="{image}" />',
            f'<meta name="twitter:image" content="{image}" />',
        ]
    if meta.get("noindex"):
        tags.append('<meta name="robots" content="noindex" />')
    return "\n  ".join(tags)


_TITLE_RE = re.compile(r"<title>.*?</title>\s*", re.IGNORECASE | re.DOTALL)
_DESCRIPTION_RE = re.compile(r"<meta\s+name=[\"']description[\"'][^>]*>\s*", re.IGNORECASE)
_HEAD_RE = re.compile(r"<head[^>]*>", re.IGNORECASE)
_CHARSET_RE = re.compile(r"<meta\s+charset=[^>]*>", re.IGNORECASE)


def inject_head(html: str, head_start: str = "", head_end: str = "") -> str:
    """Sostituisce titolo e description dell'index.html e aggiunge tag in <head>."""
    html = _TITLE_RE.sub("", html, count=1)
    html = _DESCRIPTION_RE.sub("", html, count=1)
    if head_start:
        # Subito dopo <meta charset>, che deve restare il primo tag di <head>.
        anchor = _CHARSET_RE if _CHARSET_RE.search(html) else _HEAD_RE
        html = anchor.sub(lambda m: f"{m.group(0)}\n  {head_start}", html, count=1)
    if head_end:
        html = html.replace("</head>", f"  {head_end}\n</head>", 1)
    return html


def widget_tag() -> str:
    """Widget feedback ELEFIX (obbligatorio, guida §6). Solo nel pannello.

    Il sito pubblico non lo monta: chi compra un biglietto non è utente del
    prodotto, e il modal catturerebbe i dati della pagina d'acquisto.
    """
    global _widget_warned
    src, token = settings.WIDGET_SRC, settings.WIDGET_TOKEN
    if not (src and token):
        if not _widget_warned:
            log.info(
                "Widget ELEFIX non montato: %s vuota",
                "WIDGET_SRC" if not src else "WIDGET_TOKEN",
            )
            _widget_warned = True
        return ""
    if not _widget_warned:
        # Una riga per processo anche nel caso buono (guida §6.5): "non lo
        # vedo" con questa riga nei log vuol dire guardare la console del browser.
        log.info("Widget ELEFIX attivo nel pannello (src=%s, progetto=%s)", src, settings.WIDGET_PROJECT or "-")
        _widget_warned = True
    attrs = [
        f'src="{escape(src)}"',
        "defer",
        f'data-elefix-token="{escape(token)}"',
        'data-elefix-position="bottom-right"',
    ]
    if settings.WIDGET_ENDPOINT:
        attrs.append(f'data-elefix-endpoint="{escape(settings.WIDGET_ENDPOINT)}"')
    return f"<script {' '.join(attrs)}></script>"


# ─── view ────────────────────────────────────────────────────────────────────


# I colori e il font del banner seguono l'allestimento dell'evento (--v-*),
# con i valori di ELEFIX se il tema manca.
_CONSENT_TEMA = (
    ":root{"
    "--elefix-consent-bg:var(--v-surface,#fff);"
    "--elefix-consent-fg:var(--v-on-surface,#1f2937);"
    "--elefix-consent-accent:var(--v-accent,#1f2937);"
    "--elefix-consent-accent-fg:var(--v-on-accent,#fff);"
    "--elefix-consent-border:var(--v-border,rgba(0,0,0,.14));"
    "--elefix-consent-font:var(--v-body-font,system-ui,sans-serif);"
    "}"
)


def consent_tag() -> str:
    """Banner dei cookie di ELEFIX (guida §38), solo sul sito pubblico.

    GA4 lo carica il banner, e solo dopo il consenso: il sito non carica
    gtag da sé. Senza ``CONSENT_SRC`` (sviluppo, test) niente banner.
    """
    src = getattr(settings, "CONSENT_SRC", "")
    if not src:
        return ""
    return f'<style id="elefix-consent-tema">{_CONSENT_TEMA}</style>\n  <script src="{escape(src)}" async></script>'

def client_spa(request, *args, **kwargs):
    if _looks_like_file(request.path):
        raise Http404
    html = _read_index(_client_index_path())
    if html is None:
        return _missing_build("client")
    head = meta_tags(page_meta(request))
    vetrina = showcase_head(request)
    if vetrina:
        head = f"{head}\n  {vetrina}"
    return _html_response(inject_head(html, head_start=head, head_end=consent_tag()))


def showcase_head(request) -> str:
    """Tema, dati e font dell'evento in vetrina già nell'HTML (vetrina/head.py).

    Su ogni pagina del sito: tutte prendono i colori dall'evento in vetrina.
    Non con ``?anteprima=<id>``: lì il sito chiede l'evento da vedere con le
    credenziali dell'admin. Un errore non ferma la pagina: il sito fa la richiesta.
    """
    if request.GET.get("anteprima"):
        return ""
    from vetrina.head import head_tags

    try:
        return head_tags()
    except Exception:  # noqa: BLE001
        log.exception("vetrina: dati iniziali non inseriti nell'HTML")
        return ""


def admin_spa(request, *args, **kwargs):
    if _looks_like_file(request.path):
        raise Http404
    html = _read_index(_admin_index_path())
    if html is None:
        return _missing_build("admin")
    head = (
        f"<title>Gestione · {escape(settings.SITE_NAME)}</title>\n"
        '  <meta name="robots" content="noindex" />'
    )
    return _html_response(inject_head(html, head_start=head, head_end=widget_tag()))
