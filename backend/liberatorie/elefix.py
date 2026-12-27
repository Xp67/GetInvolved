"""Client dell'add-on Firma elettronica (SES) di ELEFIX (guida §27). Tutto il contratto sta qui.

- ``POST {SIGNATURE_CREATE_URL}`` con il PDF in base64, il firmatario (nome e cognome
  separati, telefono solo E.164 di cellulare), ``order_ref`` e la posizione della firma
  → ``signer_url`` da dare a chi firma (OTP via email o SMS).
- ``GET {base}/<request_id>/`` stato; ``GET {base}/<request_id>/signed-document/`` PDF
  firmato (ELEFIX non lo archivia: lo teniamo noi).
- Senza add-on (``SIGNATURE_ENABLED != "1"`` o ``402``) si usa il percorso manuale.
"""
import base64
import logging
import re

import requests
from django.conf import settings

from piattaforma import addons

logger = logging.getLogger(__name__)

TIMEOUT = (5, 30)


class FirmaErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def non_attivo():
    return FirmaErrore(409, 'addon_non_attivo', 'Firma online non attiva: scarica il PDF, firmalo e carica la copia.')


def is_enabled():
    return (addons.addon_attivo('signature') and bool(settings.SIGNATURE_CREATE_URL)
            and bool(settings.ELEFIX_INSTANCE_AUTH_TOKEN))


def _base():
    return settings.SIGNATURE_CREATE_URL.rstrip('/')


def _headers():
    return {'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN}


def cellulare_e164(numero):
    """Solo "+" e cifre (§27.2, trappole viste in produzione); per l'Italia solo cellulari.

    Ritorna '' se il numero non è un cellulare utilizzabile: allora l'OTP va via email.
    """
    cifre = re.sub(r'[^\d+]', '', numero or '')
    if cifre.startswith('00'):
        cifre = '+' + cifre[2:]
    if not cifre.startswith('+'):
        cifre = '+39' + cifre if re.match(r'^3\d{8,9}$', cifre) else ''
    if not re.match(r'^\+\d{8,15}$', cifre):
        return ''
    if cifre.startswith('+39') and not re.match(r'^\+393\d{8,9}$', cifre):
        return ''  # fisso italiano: l'SMS non arriverebbe
    return cifre


def crea_richiesta(pdf_bytes, nome, cognome, email, telefono, codice_fiscale, order_ref, posizione):
    if not is_enabled():
        raise non_attivo()
    mobile = cellulare_e164(telefono)
    signer = {'name': nome.upper(), 'surname': cognome.upper(), 'email': email}
    if mobile:
        signer['phone'] = mobile
    if codice_fiscale:
        signer['fiscal_code'] = codice_fiscale
    body = {
        'document_b64': base64.b64encode(pdf_bytes).decode(),
        'signer': signer,
        'order_ref': order_ref,
        'otp_channel': 'email',
        'signatures': [posizione],
    }
    try:
        resp = requests.post(settings.SIGNATURE_CREATE_URL, json=body, headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        logger.warning('Firma ELEFIX non raggiungibile: %s', exc)
        raise FirmaErrore(502, 'non_disponibile', 'Firma online non disponibile: riprova o firma a mano.')
    data = _json(resp)
    if resp.status_code == 402 or (resp.status_code == 403 and data.get('code') == 'addon_required'):
        raise non_attivo()
    if resp.status_code >= 400 or not data.get('signer_url'):
        logger.warning('Firma ELEFIX: %s %s', resp.status_code, str(data)[:300])
        raise FirmaErrore(502, 'non_disponibile', 'Firma online non disponibile: riprova o firma a mano.')
    return data


def _json(resp):
    try:
        data = resp.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def stato_richiesta(request_id):
    try:
        resp = requests.get(f'{_base()}/{request_id}/', headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        raise FirmaErrore(502, 'non_disponibile', f'Firma online non raggiungibile: {exc}')
    if resp.status_code >= 400:
        raise FirmaErrore(502 if resp.status_code >= 500 else resp.status_code, 'non_disponibile',
                          'Stato della firma non disponibile.')
    return _json(resp)


def scarica_firmato(request_id):
    """PDF firmato, o None se non è ancora firmato (409)."""
    try:
        resp = requests.get(f'{_base()}/{request_id}/signed-document/', headers=_headers(), timeout=TIMEOUT)
    except requests.RequestException as exc:
        raise FirmaErrore(502, 'non_disponibile', f'Firma online non raggiungibile: {exc}')
    if resp.status_code == 409:
        return None
    if resp.status_code >= 400:
        raise FirmaErrore(502, 'non_disponibile', 'Documento firmato non disponibile.')
    return resp.content
