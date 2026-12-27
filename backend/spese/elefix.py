"""Client dell'add-on AI di ELEFIX, analisi scontrino (guida §30.3-§30.4). Tutto il contratto sta qui.

Stesse convenzioni del client di riferimento (``TechnApp/backend/elefix_ai.py``): un dict
in risposta, mai eccezioni verso il chiamante. ``{"ok": False, "disabled": True}`` =
add-on spento: il campo importo resta a mano (§30.1, fallback obbligatorio).
"""
import logging

import requests
from django.conf import settings

from piattaforma import addons

logger = logging.getLogger(__name__)

TIMEOUT = (5, 45)
MAX_FOTO = 10 * 1024 * 1024
TIPI_FOTO = ('image/jpeg', 'image/png', 'image/webp', 'image/gif')


def is_enabled():
    return (addons.addon_attivo('ai') and bool(settings.ELEFIX_AI_SCONTRINO_URL)
            and bool(settings.ELEFIX_INSTANCE_AUTH_TOKEN))


def analizza_scontrino(foto_bytes, content_type='image/jpeg', nome_file='scontrino.jpg'):
    if not is_enabled():
        return {'ok': False, 'disabled': True}
    try:
        resp = requests.post(
            settings.ELEFIX_AI_SCONTRINO_URL,
            headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN},
            files={'foto': (nome_file, foto_bytes, content_type)},
            timeout=TIMEOUT,
        )
    except requests.RequestException as exc:
        logger.warning('AI ELEFIX non raggiungibile: %s', exc)
        return {'ok': False, 'status_code': 0, 'code': 'non_raggiungibile'}
    try:
        body = resp.json() if resp.content else {}
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    if resp.status_code != 200:
        logger.info('AI ELEFIX: %s %s', resp.status_code, body.get('code', ''))
    return {**body, 'ok': resp.status_code == 200 and bool(body.get('ok')), 'status_code': resp.status_code}
