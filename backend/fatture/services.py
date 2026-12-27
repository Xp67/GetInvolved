"""Richieste di fattura: dati del cliente, emissione (SDI o manuale), nota di credito,
notifiche SDI, documento di cortesia."""
import logging
import re

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from backend import documenti_pdf as pdf

from . import elefix
from .models import RichiestaFattura

logger = logging.getLogger(__name__)

PIVA_IT = re.compile(r'^\d{11}$')
CF_IT = re.compile(r'^[A-Z0-9]{16}$')
CODICE_DEST = re.compile(r'^[A-Z0-9]{7}$')
CAP_IT = re.compile(r'^\d{5}$')
MAX_NOTIFICHE = 50

# Stati dell'ordine in cui la fattura si può chiedere: in attesa (al checkout) o pagato
STATI_ORDINE_FATTURABILE = ('pending', 'paid', 'partially_refunded')


class DatiFatturaSerializer(serializers.Serializer):
    """Dati di fatturazione del cliente, controllati come li chiede lo SDI."""
    tipo = serializers.ChoiceField(choices=RichiestaFattura.TIPO_CHOICES)
    denominazione = serializers.CharField(max_length=160)
    partita_iva = serializers.CharField(max_length=20, required=False, allow_blank=True, default='')
    codice_fiscale = serializers.CharField(max_length=16, required=False, allow_blank=True, default='')
    codice_destinatario = serializers.CharField(max_length=7, required=False, allow_blank=True, default='')
    pec = serializers.EmailField(required=False, allow_blank=True, default='')
    indirizzo = serializers.CharField(max_length=200)
    cap = serializers.CharField(max_length=10)
    comune = serializers.CharField(max_length=100)
    provincia = serializers.CharField(max_length=2, required=False, allow_blank=True, default='')
    nazione = serializers.CharField(max_length=2, required=False, default='IT')

    def validate(self, data):
        for campo in ('partita_iva', 'codice_fiscale', 'codice_destinatario', 'provincia', 'nazione'):
            data[campo] = re.sub(r'\s+', '', data.get(campo) or '').upper()
        data['denominazione'] = ' '.join(data['denominazione'].split())
        if data['partita_iva'].startswith('IT'):
            data['partita_iva'] = data['partita_iva'][2:]
        italia = data['nazione'] == 'IT'
        errori = {}
        if data['tipo'] == RichiestaFattura.TIPO_AZIENDA:
            if not data['partita_iva']:
                errori['partita_iva'] = 'Serve la partita IVA.'
            elif italia and not PIVA_IT.match(data['partita_iva']):
                errori['partita_iva'] = 'La partita IVA italiana ha 11 cifre.'
            if italia and not data['codice_destinatario'] and not data['pec']:
                errori['codice_destinatario'] = 'Serve il codice destinatario (7 caratteri) o la PEC.'
        else:
            if italia and not CF_IT.match(data['codice_fiscale']):
                errori['codice_fiscale'] = 'Il codice fiscale ha 16 caratteri.'
        if data['codice_fiscale'] and data['tipo'] == RichiestaFattura.TIPO_AZIENDA and not (
                CF_IT.match(data['codice_fiscale']) or PIVA_IT.match(data['codice_fiscale'])):
            errori['codice_fiscale'] = 'Codice fiscale non valido.'
        if data['codice_destinatario'] and not CODICE_DEST.match(data['codice_destinatario']):
            errori['codice_destinatario'] = 'Il codice destinatario ha 7 caratteri (lettere e cifre).'
        if italia:
            if not CAP_IT.match(data['cap'].strip()):
                errori['cap'] = 'Il CAP ha 5 cifre.'
            if not re.match(r'^[A-Z]{2}$', data['provincia']):
                errori['provincia'] = 'Sigla della provincia, 2 lettere (es. TO).'
        if errori:
            raise serializers.ValidationError(errori)
        data['cap'] = data['cap'].strip()
        return data


def salva_dati(order, dati):
    """Crea o aggiorna la richiesta dell'ordine. Solo finché non è stata emessa."""
    with transaction.atomic():
        richiesta = RichiestaFattura.objects.select_for_update().filter(order=order).first()
        if richiesta and richiesta.stato not in RichiestaFattura.STATI_MODIFICABILI:
            raise elefix.FatturaErrore(409, 'gia_emessa', 'La fattura è già stata emessa: per correzioni scrivi all\'organizzazione.')
        if richiesta is None:
            richiesta = RichiestaFattura(order=order)
        for campo, valore in dati.items():
            setattr(richiesta, campo, valore)
        if richiesta.stato == RichiestaFattura.STATO_SCARTATA:
            # Dati corretti: si riemette da capo
            richiesta.stato = RichiestaFattura.STATO_RICHIESTA
        richiesta.save()
    return richiesta


def emetti(richiesta, user):
    """Emissione con l'add-on: bozza + invio allo SDI. Errori come FatturaErrore."""
    if richiesta.order.status not in ('paid', 'partially_refunded'):
        raise elefix.FatturaErrore(409, 'ordine_non_pagato', 'L\'ordine non è pagato: niente fattura.')
    if richiesta.stato not in RichiestaFattura.STATI_MODIFICABILI:
        raise elefix.FatturaErrore(409, 'gia_emessa', 'Fattura già emessa o in invio.')
    try:
        invoice_id, data = elefix.crea_e_invia(richiesta)
    except elefix.FatturaErrore as exc:
        richiesta.ultimo_errore = exc.detail[:2000]
        richiesta.save(update_fields=['ultimo_errore', 'aggiornata_il'])
        raise
    richiesta.stato = RichiestaFattura.STATO_INVIATA
    richiesta.numero = str(data.get('number') or data.get('numero') or richiesta.numero or '')
    richiesta.ultimo_errore = ''
    richiesta.gestita_da = user
    richiesta.emessa_il = timezone.now()
    richiesta.save()
    return richiesta


def segna_emessa(richiesta, user, numero=''):
    """Percorso manuale: fattura emessa fuori dal sito (gestionale, commercialista)."""
    if richiesta.stato not in RichiestaFattura.STATI_MODIFICABILI:
        raise elefix.FatturaErrore(409, 'gia_emessa', 'Fattura già emessa o in invio.')
    richiesta.stato = RichiestaFattura.STATO_EMESSA_FUORI
    richiesta.numero = (numero or '').strip()[:40]
    richiesta.gestita_da = user
    richiesta.emessa_il = timezone.now()
    richiesta.ultimo_errore = ''
    richiesta.save()
    return richiesta


def annulla(richiesta, user):
    if richiesta.stato not in RichiestaFattura.STATI_MODIFICABILI:
        raise elefix.FatturaErrore(409, 'gia_emessa', 'Una fattura emessa si storna con la nota di credito.')
    richiesta.stato = RichiestaFattura.STATO_ANNULLATA
    richiesta.gestita_da = user
    richiesta.save()
    return richiesta


def emetti_nota_credito(richiesta, user, manuale=False, numero=''):
    """Nota di credito per i rimborsi fatti dopo la fattura: tramite SDI o segnata a mano."""
    if not richiesta.serve_nota_credito:
        raise elefix.FatturaErrore(409, 'nota_non_serve', 'Nessun rimborso da stornare su una fattura emessa.')
    if manuale:
        richiesta.nota_credito_stato = RichiestaFattura.NC_EMESSA_FUORI
        richiesta.nota_credito_numero = (numero or '').strip()[:40]
    else:
        if not richiesta.elefix_invoice_id:
            raise elefix.FatturaErrore(409, 'fattura_fuori', 'La fattura è stata emessa fuori dal sito: emetti anche la nota di credito fuori e segnala.')
        nc_id, data = elefix.nota_credito(richiesta, richiesta.order.refunded_cents)
        richiesta.nota_credito_id = nc_id
        richiesta.nota_credito_numero = str(data.get('number') or data.get('numero') or '')
        richiesta.nota_credito_stato = RichiestaFattura.NC_INVIATA
    richiesta.gestita_da = user
    richiesta.save()
    return richiesta


# Esiti SDI (§16.5): RC ricevuta di consegna, MC mancata consegna (la fattura è comunque
# emessa e sta nel cassetto fiscale), DT decorrenza termini, AT attestazione; NS scarto, NE esito negativo.
EVENTI_OK = {'accepted', 'delivered', 'stored', 'not_delivered', 'expired'}
NOTICE_OK = {'RC', 'MC', 'DT', 'AT', 'EC'}
EVENTI_KO = {'rejected', 'refused', 'failed'}
NOTICE_KO = {'NS', 'NE'}


def applica_evento(data):
    """Notifica SDI inoltrata da ELEFIX. Ritorna la richiesta aggiornata o None se non è nostra."""
    invoice_id = str(data.get('invoice_id') or '')
    if not invoice_id:
        return None
    with transaction.atomic():
        richiesta = (RichiestaFattura.objects.select_for_update().filter(elefix_invoice_id=invoice_id).first()
                     or RichiestaFattura.objects.select_for_update().filter(nota_credito_id=invoice_id).first())
        if richiesta is None and data.get('external_ref_kind') == 'order' and data.get('external_ref_id'):
            richiesta = RichiestaFattura.objects.select_for_update().filter(
                order__public_id=data['external_ref_id']).first() if _uuid(data['external_ref_id']) else None
            if richiesta and not richiesta.elefix_invoice_id:
                richiesta.elefix_invoice_id = invoice_id
        if richiesta is None:
            return None
        evento = str(data.get('event') or '').lower()
        notice = str(data.get('notice_type') or '').upper()
        e_nota = invoice_id == richiesta.nota_credito_id
        ok = evento in EVENTI_OK or notice in NOTICE_OK
        ko = evento in EVENTI_KO or notice in NOTICE_KO
        if e_nota:
            if ok:
                richiesta.nota_credito_stato = RichiestaFattura.NC_CONSEGNATA
            elif ko:
                richiesta.nota_credito_stato = RichiestaFattura.NC_SCARTATA
        elif richiesta.stato in (RichiestaFattura.STATO_INVIATA, RichiestaFattura.STATO_RICHIESTA,
                                 RichiestaFattura.STATO_CONSEGNATA):
            if ok:
                richiesta.stato = RichiestaFattura.STATO_CONSEGNATA
            elif ko:
                richiesta.stato = RichiestaFattura.STATO_SCARTATA
                motivo = (data.get('payload') or {}).get('reason') or (data.get('payload') or {}).get('errors') or ''
                richiesta.ultimo_errore = f'Scartata dallo SDI ({notice or evento}). {motivo}'.strip()[:2000]
        numero = (data.get('payload') or {}).get('number') if isinstance(data.get('payload'), dict) else None
        if numero and not e_nota and not richiesta.numero:
            richiesta.numero = str(numero)[:40]
        richiesta.notifiche = (list(richiesta.notifiche or []) + [{
            'at': data.get('occurred_at') or timezone.now().isoformat(), 'event': evento,
            'notice_type': notice, 'invoice_id': invoice_id, 'nota_credito': e_nota,
        }])[-MAX_NOTIFICHE:]
        richiesta.save()
        return richiesta


def _uuid(value):
    import uuid
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


def cedente_righe():
    testo = (settings.FATTURE_CEDENTE or '').strip()
    return testo or settings.SITE_NAME


def pdf_cortesia(richiesta) -> bytes:
    """Documento di cortesia: riepilogo leggibile, NON è una fattura (quella fiscale è l'XML SDI)."""
    order = richiesta.order
    righe = elefix.righe_ordine(order, con_rimborsati=True)
    aliquota = settings.FATTURE_ALIQUOTA_IVA or '22'
    tabella = [['Descrizione', 'Q.tà', 'Prezzo unitario', 'Totale']]
    totale = 0
    for r in righe:
        lordo = r['unit_gross_cents'] * r['quantity']
        totale += lordo
        tabella.append([pdf.p(r['description']), str(r['quantity']), pdf.euro(r['unit_gross_cents']), pdf.euro(lordo)])
    imponibile = sum(r['unit_price_cents'] * r['quantity'] for r in righe)
    tabella.append(['', '', 'Imponibile', pdf.euro(imponibile)])
    tabella.append(['', '', f'IVA {aliquota}%', pdf.euro(totale - imponibile)])
    tabella.append(['', '', 'Totale pagato', pdf.euro(totale)])

    cliente = [richiesta.denominazione]
    if richiesta.partita_iva:
        cliente.append(f'P.IVA {richiesta.partita_iva}')
    if richiesta.codice_fiscale:
        cliente.append(f'C.F. {richiesta.codice_fiscale}')
    cliente.append(f'{richiesta.indirizzo}, {richiesta.cap} {richiesta.comune} {richiesta.provincia}'.strip())
    if richiesta.codice_destinatario:
        cliente.append(f'Codice destinatario {richiesta.codice_destinatario}')
    if richiesta.pec:
        cliente.append(f'PEC {richiesta.pec}')

    stato = {
        RichiestaFattura.STATO_CONSEGNATA: f'Fattura elettronica emessa{" n. " + richiesta.numero if richiesta.numero else ""}: '
                                           'l\'originale è nel tuo cassetto fiscale (Agenzia delle Entrate).',
        RichiestaFattura.STATO_EMESSA_FUORI: f'Fattura emessa{" n. " + richiesta.numero if richiesta.numero else ""} dall\'organizzazione.',
    }.get(richiesta.stato, 'Fattura richiesta: l\'organizzazione la emette e la trovi nel cassetto fiscale.')

    pagato = order.paid_at.strftime('%d/%m/%Y') if order.paid_at else '—'
    flow = [
        pdf.p('Documento di cortesia', 'titolo'),
        pdf.p('DOCUMENTO NON VALIDO AI FINI FISCALI. La fattura vera è quella elettronica trasmessa allo SDI. '
              'Il titolo d\'accesso alla serata (SIAE) è un documento a parte.', 'avviso'),
        pdf.p('Emesso da', 'etichetta'), pdf.p(cedente_righe()), pdf.spazio(),
        pdf.p('Intestato a', 'etichetta'), pdf.p('\n'.join(cliente)), pdf.spazio(),
        pdf.p(f'Ordine {order.reference} · {order.event.title} · pagato il {pagato}'), pdf.spazio(),
        pdf.tabella(tabella, larghezze=[9 * pdf.cm, 1.5 * pdf.cm, 3.2 * pdf.cm, 3.3 * pdf.cm]),
        pdf.spazio(),
    ]
    if order.refunded_cents:
        flow.append(pdf.p(f'Rimborsato: {pdf.euro(order.refunded_cents)}.'))
    flow.append(pdf.p(stato, 'piccolo'))
    return pdf.costruisci(flow, titolo=f'Documento di cortesia {order.reference}')
