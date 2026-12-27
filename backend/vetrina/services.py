"""Evento in vetrina, tema calcolato e cache della risposta pubblica."""
from __future__ import annotations

from django.conf import settings
from django.core.cache import cache

from . import font_caricati
from .models import SHOWCASE_VISIBLE_STATUSES, EventTheme, SiteSettings

CACHE_KEY = 'vetrina:pubblica:v3'


def cache_seconds() -> int:
    return int(getattr(settings, 'VETRINA_CACHE_SECONDS', 30))


def invalidate() -> None:
    cache.delete(CACHE_KEY)


def theme_for(event) -> EventTheme:
    """L'allestimento dell'evento, o quello predefinito (non salvato) se manca."""
    try:
        return event.theme
    except EventTheme.DoesNotExist:
        return EventTheme(event=event)


def showcase_event():
    """L'evento in vetrina se è visibile al pubblico, altrimenti None."""
    from api.models import Event

    event_id = (
        SiteSettings.objects.filter(pk=1).values_list('showcase_event_id', flat=True).first()
    )
    if not event_id:
        return None
    return (
        Event.objects.filter(pk=event_id, status__in=SHOWCASE_VISIBLE_STATUSES)
        .select_related('theme', 'theme__heading_font_custom', 'theme__body_font_custom', 'organizer')
        .first()
    )


def contrast_color(hex_color: str) -> str:
    """Nero o bianco, quello più leggibile sopra ``hex_color`` (luminanza WCAG)."""
    try:
        value = hex_color.lstrip('#')
        channels = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    except (ValueError, AttributeError, IndexError):
        return '#000000'

    def linear(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (linear(c) for c in channels)
    luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    # contrasto con il nero (L+0.05)/0.05 contro quello con il bianco 1.05/(L+0.05)
    return '#000000' if (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) else '#FFFFFF'


def _url(field) -> str | None:
    return field.url if field else None


def theme_payload(event) -> dict:
    """Il tema completo dell'evento per il sito pubblico (URL delle immagini relativi)."""
    theme = theme_for(event)
    return {
        'background_color': event.background_color or '#FFFFFF',
        'surface_color': theme.surface_color,
        'text_color': theme.text_color,
        'primary_color': theme.primary_color,
        'on_primary_color': contrast_color(theme.primary_color),
        'accent_color': theme.accent_color,
        'on_accent_color': contrast_color(theme.accent_color),
        'heading_font': theme.heading_font,
        'body_font': theme.body_font,
        # font scaricati nei media (font_caricati.py): se ci sono vincono sulle
        # chiavi qui sopra, nel sito e in head.py
        'fonts': {
            'heading': font_caricati.descriptor(theme.heading_font_custom),
            'body': font_caricati.descriptor(theme.body_font_custom),
        },
        'background_image': _url(theme.background_image),
        'hero_image': _url(event.hero_image),
        'poster_image': _url(event.poster_image),
        'logo': _url(event.organizer_logo),
        'og_image': _url(og_image_field(event)),
        'updated_at': theme.updated_at.isoformat() if theme.updated_at else None,
    }


def og_image_field(event):
    """Immagine per le anteprime social: quella del tema, poi hero, poi locandina."""
    theme = theme_for(event)
    return theme.og_image or event.hero_image or event.poster_image or None


def event_payload(event) -> dict:
    from api.serializers import EventSerializer

    # Senza request i FileField danno URL relativi (/media/...): la risposta
    # in cache vale per tutti i domini dell'istanza.
    return EventSerializer(event).data


def payload_for(event, preview: bool = False) -> dict:
    if event is None:
        return {'event': None, 'theme': None, 'preview': preview}
    return {'event': event_payload(event), 'theme': theme_payload(event), 'preview': preview}


def public_payload() -> dict:
    """La risposta di ``GET /api/vetrina/``, in cache per ``VETRINA_CACHE_SECONDS``."""
    data = cache.get(CACHE_KEY)
    if data is None:
        data = payload_for(showcase_event())
        cache.set(CACHE_KEY, data, cache_seconds())
    return data
