"""Client del broker di fatturazione elettronica SDI di ELEFIX (guida §16). Tutto il contratto sta qui.

ELEFIX tiene l'account presso il provider SDI (openapi.com) e il cedente registrato:
l'istanza chiama

    {INVOICING_BASE_URL}/api/v1/invoicing/instances/<slug>/...
    X-Elefix-Auth-Token: <ELEFIX_INSTANCE_AUTH_TOKEN>

La guida dà questi endpoint come "contratto target" (fase 1B): qui sono isolati
perché un aggiustamento delle firme tocchi solo questo file.

- ``invoices/`` crea la bozza (idempotente sul ref esterno), ``<id>/submit/`` la manda
  allo SDI, ``<id>/pdf/`` dà un URL temporaneo al PDF, ``<id>/credit-note/`` la nota di
  credito TD04 collegata.
- ``INVOICING_ENABLED != "1"`` o ``403 addon_required`` / ``402``: add-on spento, si usa
  il percorso manuale (documento di cortesia, fattura emessa fuori).
"""
import logging
from decimal import ROUND_HALF_UP, Decimal

import requests
from django.conf import settings

from piattaforma import addons

logger = logging.getLogger(__name__)

TIMEOUT = (5, 30)


class FatturaErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def non_attivo():
    return FatturaErrore(409, 'addon_non_attivo',
                         'Fatturazione elettronica non attiva: emetti la fattura col tuo gestionale e segnala come emessa.')


def is_enabled():
    return (addons.addon_attivo('invoicing_sdi') and bool(settings.ELEFIX_INSTANCE_AUTH_TOKEN)
            and bool(settings.ELEFIX_INSTANCE_SLUG) and bool(settings.INVOICING_BASE_URL))


def setup_url():
    """Pagina del portale ELEFIX dove il proprietario attiva l'add-on (§16.3)."""
    base = settings.ELEFIX_PUBLIC_BASE_URL or settings.ELEFIX_BASE_URL
    return f'{base}/client/invoicing/setup/{settings.ELEFIX_INSTANCE_SLUG}' if base and settings.ELEFIX_INSTANCE_SLUG else ''


def _url(path):
    return f'{settings.INVOICING_BASE_URL}/api/v1/invoicing/instances/{settings.ELEFIX_INSTANCE_SLUG}/{path}'


def _call(method, path, body=None):
    if not is_enabled():
        raise non_attivo()
    try:
        resp = requests.request(method, _url(path), json=body, timeout=TIMEOUT,
                                headers={'X-Elefix-Auth-Token': settings.ELEFIX_INSTANCE_AUTH_TOKEN})
    except requests.RequestException as exc:
        logger.warning('Fatturazione ELEFIX non raggiungibile: %s', exc)
        raise FatturaErrore(502, 'non_disponibile', 'Servizio di fatturazione non raggiungibile: riprova tra poco.')
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    if resp.status_code < 400:
        return data
    code = data.get('code') or ''
    detail = data.get('detail') or data.get('error') or ''
    logger.warning('Fatturazione ELEFIX %s %s: %s %s', method, path, resp.status_code, code)
    if resp.status_code == 402 or (resp.status_code == 403 and code == 'addon_required'):
        raise non_attivo()
    if resp.status_code == 400:
        raise FatturaErrore(400, code or 'dati_non_validi', f'Dati della fattura rifiutati: {detail or resp.text[:300]}')
    if resp.status_code == 409:
        raise FatturaErrore(409, code or 'conflitto', detail or 'Operazione non possibile nello stato attuale della fattura.')
    raise FatturaErrore(502, 'non_disponibile', 'Servizio di fatturazione non disponibile: riprova tra poco.')


def stato_account():
    """``GET account/``: stato dell'InvoiceAccount (enabled, plan, soglia). None se non risponde."""
    try:
        return _call('GET', 'account/')
    except FatturaErrore:
        return None


def _netto(lordo_cents, aliquota):
    """Imponibile di un prezzo IVA inclusa, al centesimo."""
    return int((Decimal(lordo_cents) * 100 / (100 + aliquota)).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def righe_ordine(order, con_rimborsati=False):
    """Una riga per fascia e prezzo pagato (sconti PR già ripartiti sui biglietti).

    Per lo SDI solo i biglietti validi; il documento di cortesia mostra anche i rimborsati.
    """
    from api.models import Ticket

    aliquota = Decimal(settings.FATTURE_ALIQUOTA_IVA or '22')
    stati = Ticket.ACTIVE_STATUSES + ((Ticket.STATUS_REFUNDED,) if con_rimborsati else ())
    gruppi = {}
    for t in order.tickets.filter(status__in=stati).select_related('category').order_by('id'):
        chiave = (t.category.name, t.unit_price_cents)
        gruppi[chiave] = gruppi.get(chiave, 0) + 1
    righe = []
    for (nome, lordo), quantita in gruppi.items():
        righe.append({
            'description': f'Biglietto "{nome}" - {order.event.title}',
            'quantity': quantita,
            'unit_price_cents': _netto(lordo, aliquota),
            'unit_gross_cents': lordo,
            'vat_rate': f'{aliquota:.2f}',
        })
    return righe


def cliente(richiesta):
    return {
        'kind': 'company' if richiesta.tipo == richiesta.TIPO_AZIENDA else 'person',
        'name': richiesta.denominazione,
        'vat_number': richiesta.partita_iva,
        'fiscal_code': richiesta.codice_fiscale,
        'sdi_code': richiesta.codice_destinatario or '0000000',
        'pec': richiesta.pec,
        'address': {
            'street': richiesta.indirizzo, 'zip': richiesta.cap, 'city': richiesta.comune,
            'province': richiesta.provincia, 'country': richiesta.nazione,
        },
    }


def crea_e_invia(richiesta):
    """Bozza + invio allo SDI. Idempotente: un secondo tentativo riusa la bozza già creata."""
    order = richiesta.order
    invoice_id = richiesta.elefix_invoice_id
    if not invoice_id:
        data = _call('POST', 'invoices/', {
            'external_ref_kind': 'order',
            'external_ref_id': str(order.public_id),
            'idempotency_key': f'getinvolved-order-{order.public_id}',
            'invoice_type': 'TD01',
            'currency': (order.currency or 'eur').upper(),
            'customer': cliente(richiesta),
            'lines': righe_ordine(order),
            'payment': {'paid': True, 'paid_at': order.paid_at.isoformat() if order.paid_at else None},
            'notes': f'Ordine {order.reference}',
        })
        invoice_id = str(data.get('id') or data.get('invoice_id') or '')
        if not invoice_id:
            raise FatturaErrore(502, 'risposta_non_valida', 'Il servizio di fatturazione non ha restituito la fattura.')
        richiesta.elefix_invoice_id = invoice_id
        richiesta.save(update_fields=['elefix_invoice_id', 'aggiornata_il'])
    data = _call('POST', f'invoices/{invoice_id}/submit/', {})
    return invoice_id, data


def nota_credito(richiesta, importo_cents, motivo=''):
    data = _call('POST', f'invoices/{richiesta.elefix_invoice_id}/credit-note/', {
        'amount_cents': importo_cents,
        'reason': motivo or f'Rimborso ordine {richiesta.order.reference}',
        'idempotency_key': f'getinvolved-cn-{richiesta.order.public_id}-{importo_cents}',
    })
    return str(data.get('id') or data.get('invoice_id') or data.get('credit_note_id') or ''), data


def url_pdf(invoice_id):
    """URL temporaneo (5 minuti) al PDF della fattura elettronica."""
    data = _call('GET', f'invoices/{invoice_id}/pdf/')
    return data.get('url') or data.get('pdf_url') or ''
