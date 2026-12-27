"""Client del broker Open Banking di ELEFIX (guida §28.2). Tutto il contratto sta qui.

ELEFIX custodisce le credenziali Enable Banking e i token PSD2: l'istanza chiama

    {ELEFIX_BASE_URL}/api/v1/banking/instances/<slug>/{connect,aspsps,sync,disconnect}/
    X-Elefix-Auth-Token: <ELEFIX_INSTANCE_AUTH_TOKEN>

Senza add-on ELEFIX risponde 403 ``addon_required`` a connect (POST), aspsps e sync: è
uno stato, non un errore; resta il percorso manuale ("segna come pagato").
"""
import logging

import requests
from django.conf import settings

from backend.addon_comuni import elefix_configurato
from piattaforma import addons

logger = logging.getLogger(__name__)

TIMEOUT = (5, 30)


class BancaErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def non_attivo():
    return BancaErrore(409, 'addon_non_attivo',
                       'Lettura dei bonifici non attiva: segna gli ordini come pagati quando vedi il bonifico in banca.')


def is_enabled():
    return addons.addon_attivo('open_banking') and elefix_configurato()


def ambiente():
    return settings.OPEN_BANKING_ENVIRONMENT or 'sandbox'


def _url(path):
    return f'{settings.ELEFIX_BASE_URL}/api/v1/banking/instances/{settings.ELEFIX_INSTANCE_SLUG}/{path}'


def _call(method, path, body=None, params=None):
    if not is_enabled():
        raise non_attivo()
    try:
        resp = requests.request(method, _url(path), json=body, params=params, timeout=TIMEOUT,
                                headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN})
    except requests.RequestException as exc:
        logger.warning('Open Banking ELEFIX non raggiungibile: %s', exc)
        raise BancaErrore(502, 'non_disponibile', 'Collegamento con la banca non disponibile: riprova tra poco.')
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if resp.status_code < 400:
        return data
    code = data.get('code') if isinstance(data, dict) else ''
    logger.warning('Open Banking ELEFIX %s %s: %s %s', method, path, resp.status_code, code or '')
    if resp.status_code == 403 and code == 'addon_required':
        raise non_attivo()
    if resp.status_code == 400:
        detail = data.get('detail') if isinstance(data, dict) else ''
        raise BancaErrore(400, code or 'richiesta_non_valida', detail or 'Richiesta non valida.')
    raise BancaErrore(502, 'non_disponibile', 'Collegamento con la banca non disponibile: riprova tra poco.')


def stato():
    """``GET connect/``: {connected, status, environment, aspsp_name, account_ref, consent_expires_at, ...}."""
    return _call('GET', 'connect/', params={'environment': ambiente()})


def banche(paese='IT'):
    data = _call('GET', 'aspsps/', params={'environment': ambiente(), 'country': paese})
    elenco = data if isinstance(data, list) else (data.get('aspsps') or data.get('results') or [])
    return [{'name': b.get('name', ''), 'country': b.get('country', paese), 'logo': b.get('logo', '')}
            for b in elenco if isinstance(b, dict) and b.get('name')]


def collega(nome_banca, paese='IT'):
    """Avvia (o rinnova) il consenso: URL della banca dove portare il browser per la SCA."""
    data = _call('POST', 'connect/', {'environment': ambiente(), 'aspsp_name': nome_banca, 'aspsp_country': paese})
    url = data.get('authorization_url') or ''
    if not url:
        raise BancaErrore(502, 'non_disponibile', 'La banca non ha restituito il collegamento.')
    return url


def leggi():
    """Lettura in più oltre alle tre giornaliere di ELEFIX: {ok, fetched, credits, new, status}."""
    return _call('POST', 'sync/', {'environment': ambiente()})


def scollega():
    return _call('POST', 'disconnect/', {'environment': ambiente()})
