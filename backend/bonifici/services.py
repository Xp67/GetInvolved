"""Ordini pagati con bonifico: istruzioni, abbinamento dei movimenti, "segna come pagato".

La causale è il codice dell'ordine (8 caratteri senza 0/O/1/I, ``biglietteria.models._short_code``):
si cerca nel testo della causale. I biglietti partono solo da ``services.confirm_payment``
della biglietteria, come per la carta: stessi lock, stessa capienza, stessa idempotenza
(``payment_intent_id`` = ``bonifico:<external_id>`` o ``manuale:<ordine>``).
"""
import logging
import re
from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone

from biglietteria import services as biglietteria
from biglietteria.models import Order

from .models import ImpostazioniBonifico, Movimento

logger = logging.getLogger(__name__)

PREFISSO_CAUSALE = 'BIGLIETTI'
CODICE_RE = re.compile(r'(?<![A-Z0-9])([A-HJ-NP-Z2-9]{8})(?![A-Z0-9])')
# Stati dell'ordine in cui un bonifico arrivato si accetta: dopo la scadenza i biglietti
# partono se i posti ci sono ancora, altrimenti l'ordine va a rimborso (confirm_payment).
STATI_PAGABILI = (Order.STATUS_PENDING, Order.STATUS_EXPIRED, Order.STATUS_CANCELLED, Order.STATUS_FAILED)


class BonificoErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def durata_prenotazione():
    """Per quanto un ordine con bonifico tiene i posti. None = bonifico non offerto."""
    imp = ImpostazioniBonifico.load()
    return timedelta(days=imp.giorni_per_pagare) if imp.utilizzabile else None


def config_pubblica():
    imp = ImpostazioniBonifico.load()
    return {'bonifico_available': imp.utilizzabile,
            'bonifico_days': imp.giorni_per_pagare if imp.utilizzabile else None}


def causale(order):
    return f'{PREFISSO_CAUSALE} {order.reference}'


def istruzioni(order):
    imp = ImpostazioniBonifico.load()
    return {
        'provider': Order.PROVIDER_BONIFICO,
        'flow': 'bonifico',
        'intestatario': imp.intestatario,
        'iban': imp.iban,
        'banca': imp.banca,
        'causale': causale(order),
        'amount_cents': order.total_cents,
        'currency': order.currency,
        'expires_at': order.expires_at.isoformat(),
    }


def _codici(testo):
    return set(CODICE_RE.findall((testo or '').upper()))


def _conferma(order, payment_id, importo_cents):
    order, esito = biglietteria.confirm_payment(order.pk, payment_id, importo_cents, Order.PROVIDER_BONIFICO)
    return order, esito


NOTE_ESITO = {
    'issued': 'Biglietti emessi.',
    'already_processed': 'Già registrato.',
    'duplicate': 'Ordine già pagato: pagamento doppio da restituire.',
    'no_capacity': 'Arrivato dopo la scadenza a posti esauriti: da restituire.',
    'underpaid': 'Importo inferiore al totale: da restituire.',
}


def abbina_automatico(mov):
    """Cerca l'ordine nella causale e, se l'importo torna, emette i biglietti."""
    codici = _codici(mov.causale)
    if not codici:
        mov.esito, mov.nota = Movimento.ESITO_NON_TROVATO, ''
        mov.save(update_fields=['esito', 'nota'])
        return mov
    ordini = list(Order.objects.filter(reference__in=codici, payment_provider=Order.PROVIDER_BONIFICO))
    if len(ordini) != 1:
        mov.esito = Movimento.ESITO_NON_TROVATO if not ordini else Movimento.ESITO_DA_VERIFICARE
        mov.nota = '' if not ordini else 'Più ordini nella causale.'
        mov.save(update_fields=['esito', 'nota'])
        return mov
    order = ordini[0]
    mov.ordine = order
    if mov.valuta.lower() != (order.currency or 'eur').lower() or mov.importo_cents != order.total_cents:
        mov.esito = Movimento.ESITO_DA_VERIFICARE
        mov.nota = (f'Importo {mov.importo_cents / 100:.2f} {mov.valuta}, '
                    f'atteso {order.total_cents / 100:.2f} {order.currency.upper()}.')
    elif order.status not in STATI_PAGABILI:
        mov.esito = Movimento.ESITO_DA_VERIFICARE
        mov.nota = f'Ordine {order.get_status_display().lower()}: controlla se è un doppio pagamento.'
    else:
        order, esito = _conferma(order, f'bonifico:{mov.external_id}', mov.importo_cents)
        mov.esito = Movimento.ESITO_ABBINATO if esito in ('issued', 'already_processed') else Movimento.ESITO_DA_VERIFICARE
        mov.nota = NOTE_ESITO.get(esito, esito)
    mov.save(update_fields=['ordine', 'esito', 'nota'])
    return mov


def _data(valore):
    try:
        return date.fromisoformat(str(valore)[:10]) if valore else None
    except ValueError:
        return None


def registra_movimenti(transazioni, ambiente):
    """Webhook §28.3. Idempotente su external_id: un movimento già visto non fa nulla."""
    nuovi = 0
    for tx in transazioni or []:
        if not isinstance(tx, dict) or not tx.get('external_id'):
            continue
        try:
            importo = int(tx.get('amount_cents') or 0)
        except (TypeError, ValueError):
            continue
        if importo <= 0:
            continue
        try:
            with transaction.atomic():
                mov = Movimento.objects.create(
                    external_id=str(tx['external_id'])[:255], ambiente=str(ambiente or '')[:10] or 'sandbox',
                    importo_cents=importo, valuta=str(tx.get('currency') or 'EUR')[:3].upper(),
                    data_valuta=_data(tx.get('value_date')), causale=str(tx.get('causale') or '')[:2000],
                    controparte_nome=str(tx.get('counterparty_name') or '')[:200],
                    controparte_iban=str(tx.get('counterparty_iban') or '')[:34],
                )
                abbina_automatico(mov)
        except IntegrityError:
            continue  # già ricevuto (stesso external_id)
        nuovi += 1
    return nuovi


def abbina_manuale(mov, riferimento, user):
    """Lo staff dice a quale ordine va un movimento che non si è abbinato da solo."""
    if mov.esito == Movimento.ESITO_ABBINATO:
        raise BonificoErrore(409, 'gia_abbinato', 'Movimento già abbinato.')
    order = Order.objects.filter(reference__iexact=(riferimento or '').strip()).first()
    if order is None:
        raise BonificoErrore(404, 'ordine_non_trovato', 'Nessun ordine con questo codice.')
    if order.status not in STATI_PAGABILI:
        raise BonificoErrore(409, 'ordine_non_pagabile', f'Ordine {order.get_status_display().lower()}.')
    if mov.importo_cents < order.total_cents:
        raise BonificoErrore(409, 'importo_insufficiente',
                             f'Il bonifico ({mov.importo_cents / 100:.2f}) è meno del totale ({order.total_cents / 100:.2f}).')
    if order.payment_provider != Order.PROVIDER_BONIFICO:
        Order.objects.filter(pk=order.pk, status__in=STATI_PAGABILI).update(payment_provider=Order.PROVIDER_BONIFICO)
    order, esito = _conferma(order, f'bonifico:{mov.external_id}', order.total_cents)
    mov.ordine = order
    mov.esito = Movimento.ESITO_ABBINATO if esito in ('issued', 'already_processed') else Movimento.ESITO_DA_VERIFICARE
    mov.nota = NOTE_ESITO.get(esito, esito) + (f' Abbinato a mano da {user.get_full_name() or user.username}.' if user else '')
    mov.gestito_da, mov.gestito_il = user, timezone.now()
    mov.save()
    return mov, esito


def ignora(mov, user):
    if mov.esito == Movimento.ESITO_ABBINATO:
        raise BonificoErrore(409, 'gia_abbinato', 'Movimento già abbinato a un ordine.')
    mov.esito, mov.gestito_da, mov.gestito_il = Movimento.ESITO_IGNORATO, user, timezone.now()
    mov.save(update_fields=['esito', 'gestito_da', 'gestito_il'])
    return mov


def segna_pagato(order, user):
    """Fallback senza add-on: lo staff ha visto il bonifico in banca."""
    if order.payment_provider != Order.PROVIDER_BONIFICO:
        raise BonificoErrore(409, 'non_bonifico', 'Solo gli ordini con bonifico si segnano come pagati.')
    if order.status not in STATI_PAGABILI:
        raise BonificoErrore(409, 'ordine_non_pagabile', f'Ordine {order.get_status_display().lower()}.')
    order, esito = _conferma(order, f'manuale:{order.public_id}', order.total_cents)
    logger.info('Ordine %s segnato come pagato da %s: %s', order.reference, user, esito)
    return order, esito
