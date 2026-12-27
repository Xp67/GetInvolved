"""Risposta pubblica di ``GET /api/chi-siamo/`` e la sua cache."""
from __future__ import annotations

from django.conf import settings
from django.core.cache import cache

from .models import Intro, Tappa

CACHE_KEY = 'chisiamo:pubblica:v1'


def cache_seconds() -> int:
    return int(getattr(settings, 'CHI_SIAMO_CACHE_SECONDS', 30))


def invalidate() -> None:
    cache.delete(CACHE_KEY)


def _url(field) -> str | None:
    return field.url if field else None


def build_payload() -> dict:
    intro = Intro.objects.filter(pk=1).first()
    tappe = Tappa.objects.filter(pubblicata=True)
    return {
        'intro': {
            'titolo': intro.titolo if intro else '',
            'testo': intro.testo if intro else '',
            'immagine': _url(intro.immagine) if intro else None,
        },
        'tappe': [
            {
                'id': t.pk,
                'anno': t.anno,
                'data': t.data.isoformat() if t.data else None,
                'titolo': t.titolo,
                'testo': t.testo,
                'immagine': _url(t.immagine),
                'tipo': t.tipo,
                'luogo': t.luogo,
            }
            for t in tappe
        ],
    }


def cached_payload() -> dict:
    """Payload con URL relativi (/media/...), in cache: vale per tutti i domini dell'istanza."""
    data = cache.get(CACHE_KEY)
    if data is None:
        data = build_payload()
        cache.set(CACHE_KEY, data, cache_seconds())
    return data


def public_payload(request=None) -> dict:
    """Il payload pubblico con gli URL delle immagini assoluti per il dominio della richiesta."""
    data = cached_payload()

    def absolute(url):
        if url and request is not None and url.startswith('/'):
            return request.build_absolute_uri(url)
        return url

    return {
        'intro': {**data['intro'], 'immagine': absolute(data['intro']['immagine'])},
        'tappe': [{**t, 'immagine': absolute(t['immagine'])} for t in data['tappe']],
    }
