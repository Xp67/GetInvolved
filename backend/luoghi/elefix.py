"""Client dell'add-on Google Maps di ELEFIX (guida §25). Tutto il contratto sta qui.

ELEFIX custodisce la chiave Google e fa da broker: noi chiamiamo i due URL che inietta
(`GOOGLE_MAPS_AUTOCOMPLETE_URL`, `GOOGLE_MAPS_PLACE_URL`) con `X-Elefix-Auth-Token`.
Costi: lo stesso `session` per tutta la digitazione e per il dettaglio finale fa
fatturare a Google una sola sessione; il frontend lo rigenera dopo ogni selezione.
"""
import logging

import requests
from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)

TIMEOUT = 5  # il campo deve rispondere subito: meglio nessun suggerimento che un'attesa
MIN_CHARS = 3  # sotto i 3 caratteri ELEFIX risponde comunque con una lista vuota
# ELEFIX ha detto "add-on non attivo" (403): per un po' non lo richiamiamo
SPENTO_CACHE_KEY = 'luoghi:addon_spento'
SPENTO_SECONDI = 300

# Campi del dettaglio luogo (guida §25.2) che passiamo al pannello
CAMPI_DETTAGLIO = (
    'place_id', 'formatted_address', 'route', 'street_number', 'postal_code', 'locality',
    'province', 'region', 'country', 'country_code', 'lat', 'lng',
)


class LuoghiErrore(Exception):
    """Errore pulito verso il pannello: `status` HTTP e `code` stabile."""

    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def non_attivo(detail='Ricerca indirizzi non attiva: scrivi l\'indirizzo a mano.'):
    return LuoghiErrore(503, 'non_attivo', detail)


def is_configured():
    """L'add-on è acceso da ELEFIX e abbiamo URL e token per chiamarlo."""
    return (settings.GOOGLE_MAPS_ENABLED == '1' and bool(settings.ELEFIX_INSTANCE_AUTH_TOKEN)
            and bool(settings.GOOGLE_MAPS_AUTOCOMPLETE_URL) and bool(settings.GOOGLE_MAPS_PLACE_URL))


def is_active():
    return is_configured() and not cache.get(SPENTO_CACHE_KEY)


def _get(url, params):
    if not is_active():
        raise non_attivo()
    try:
        resp = requests.get(url, params=params, timeout=TIMEOUT,
                            headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN})
    except requests.RequestException as exc:
        logger.warning('Google Maps ELEFIX non raggiungibile: %s', exc)
        raise LuoghiErrore(502, 'non_disponibile', 'Ricerca indirizzi non disponibile: riprova tra poco.')
    try:
        data = resp.json()
    except ValueError:
        data = None
    code = data.get('code') if isinstance(data, dict) else None
    if resp.status_code < 400 and isinstance(data, dict):
        return data
    logger.warning('Google Maps ELEFIX: %s %s', resp.status_code, code or '')
    if resp.status_code == 403 and code == 'addon_required':
        cache.set(SPENTO_CACHE_KEY, True, SPENTO_SECONDI)
        raise non_attivo()
    if resp.status_code == 503:  # config_error: ELEFIX non ha la chiave Google
        raise non_attivo('Ricerca indirizzi non configurata su ELEFIX: scrivi l\'indirizzo a mano.')
    if resp.status_code == 429:  # global_quota_exhausted: tetto globale di ELEFIX
        raise LuoghiErrore(429, 'quota_esaurita', 'Ricerca indirizzi in pausa: scrivi l\'indirizzo a mano.')
    if resp.status_code == 400:
        raise LuoghiErrore(400, code or 'richiesta_non_valida', 'Richiesta non valida.')
    # 401/403 token, 502 places_error, 5xx, JSON non valido
    raise LuoghiErrore(502, 'non_disponibile', 'Ricerca indirizzi non disponibile: riprova tra poco.')


def suggerimenti(q, session):
    """Suggerimenti per il testo `q`: lista di {place_id, description, main_text, secondary_text}."""
    q = ' '.join((q or '').split())
    if len(q) < MIN_CHARS:
        return []
    data = _get(settings.GOOGLE_MAPS_AUTOCOMPLETE_URL, {'q': q, 'session': session, 'lang': 'it', 'region': 'it'})
    risultati = []
    for s in data.get('suggestions') or []:
        if not isinstance(s, dict) or not s.get('place_id'):
            continue
        risultati.append({
            'place_id': str(s['place_id']),
            'description': s.get('description') or '',
            'main_text': s.get('main_text') or s.get('description') or '',
            'secondary_text': s.get('secondary_text') or '',
        })
    return risultati


def dettaglio(place_id, session):
    """Indirizzo strutturato del luogo scelto, con lo stesso `session` dei suggerimenti."""
    data = _get(settings.GOOGLE_MAPS_PLACE_URL, {'place_id': place_id, 'session': session, 'lang': 'it'})
    return {campo: data.get(campo, None if campo in ('lat', 'lng') else '') for campo in CAMPI_DETTAGLIO}
