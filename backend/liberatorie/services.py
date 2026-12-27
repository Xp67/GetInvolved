"""Liberatorie: PDF da firmare, firma online (SES) o copia firmata caricata, verifica dello staff."""
import base64
import logging
from datetime import date

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.units import cm
from reportlab.platypus import Flowable

from backend import documenti_pdf as pdf

from . import elefix, testi
from .models import ImpostazioniLiberatorie, Liberatoria

logger = logging.getLogger(__name__)

MAX_UPLOAD = 10 * 1024 * 1024
TIPI_CARICABILI = {
    'application/pdf': b'%PDF',
    'image/jpeg': b'\xff\xd8\xff',
    'image/png': b'\x89PNG',
}
TITOLI = {
    Liberatoria.TIPO_FOTO_VIDEO: 'Liberatoria foto e video',
    Liberatoria.TIPO_MINORI: 'Consenso del genitore per un minore',
}


class LiberatoriaErrore(Exception):
    def __init__(self, status, code, detail):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def impostazioni(evento):
    obj, _ = ImpostazioniLiberatorie.objects.get_or_create(evento=evento)
    return obj


class RiquadroFirma(Flowable):
    """Riquadro "Firma" che ricorda dove è finito, per dire al provider dove apporre il segno."""

    def __init__(self, larghezza=8 * cm, altezza=2.6 * cm):
        super().__init__()
        self.width, self.height = larghezza, altezza
        self.posizione = None

    def draw(self):
        c = self.canv
        c.setStrokeColor(colors.HexColor('#555555'))
        c.rect(0, 0, self.width, self.height)
        c.setFont('Helvetica', 8)
        c.drawString(4, self.height - 10, 'Firma')
        # Angolo in alto a sinistra in punti, con l'origine in alto a sinistra della pagina
        x, y = c.absolutePosition(0, self.height)
        _, altezza_pagina = c._pagesize
        self.posizione = {'page': c.getPageNumber(), 'x': round(x), 'y': round(altezza_pagina - y)}


def genera_pdf(lib):
    """PDF della liberatoria con i dati di chi firma; ritorna (bytes, posizione della firma)."""
    ticket = lib.ticket
    evento = ticket.category.event
    quando = evento.date.strftime('%d/%m/%Y') if evento.date else 'data da definire'
    dati = [
        ['Evento', pdf.p(f'{evento.title} · {quando} · {evento.location or ""}'.strip(' ·'))],
        ['Biglietto', pdf.p(f'{ticket.category.name} · {ticket.ticket_code}')],
        ['Titolare del biglietto', pdf.p(ticket.display_holder_name)],
        ['Firmatario', pdf.p(f'{lib.firmatario_nome} {lib.firmatario_cognome}')],
        ['Email', pdf.p(lib.firmatario_email)],
    ]
    if lib.firmatario_codice_fiscale:
        dati.append(['Codice fiscale', pdf.p(lib.firmatario_codice_fiscale)])
    if lib.tipo == Liberatoria.TIPO_MINORI:
        nascita = lib.minore_data_nascita.strftime('%d/%m/%Y') if lib.minore_data_nascita else '—'
        dati.append(['Minore', pdf.p(f'{lib.minore_nome}, nato/a il {nascita}')])
    riquadro = RiquadroFirma()
    flow = [
        pdf.p(TITOLI[lib.tipo], 'titolo'),
        pdf.p(testi.AVVISO_BOZZA, 'avviso') if testi.AVVISO_BOZZA in lib.testo else pdf.spazio(0.1),
        pdf.tabella(dati, larghezze=[4.5 * cm, 12.5 * cm], intestazione=False),
        pdf.spazio(),
    ]
    flow += [pdf.p(par) for par in lib.testo.split('\n\n') if par.strip()]
    flow += [
        pdf.spazio(0.6),
        pdf.p(f'Luogo e data: ______________________   Documento generato il {timezone.localdate().strftime("%d/%m/%Y")}',
              'piccolo'),
        pdf.spazio(0.4),
        riquadro,
        pdf.spazio(0.3),
        pdf.p(f'Codice documento {lib.public_id}', 'piccolo'),
    ]
    contenuto = pdf.costruisci(flow, titolo=TITOLI[lib.tipo])
    return contenuto, riquadro.posizione or {'page': 1, 'x': 60, 'y': 210}


def _pulisci(valore, n):
    return ' '.join(str(valore or '').split())[:n]


def prepara(ticket, tipo, dati, user):
    """Crea (o rifà, se non ancora firmata) la liberatoria del biglietto e prova la firma online.

    Ritorna (liberatoria, avviso): avviso non vuoto se la firma online non è partita e si
    è passati al percorso manuale.
    """
    imp = impostazioni(ticket.category.event)
    if tipo not in imp.tipi_attivi():
        raise LiberatoriaErrore(409, 'non_richiesta', 'Questa liberatoria non è prevista per l\'evento.')
    with transaction.atomic():
        lib = Liberatoria.objects.select_for_update().filter(ticket=ticket, tipo=tipo).first()
        if lib and lib.stato in (Liberatoria.STATO_FIRMATA, Liberatoria.STATO_CARICATA):
            raise LiberatoriaErrore(409, 'gia_firmata', 'Liberatoria già firmata o in verifica.')
        lib = lib or Liberatoria(ticket=ticket, tipo=tipo)
        lib.firmatario_nome = _pulisci(dati['nome'], 80)
        lib.firmatario_cognome = _pulisci(dati['cognome'], 80)
        lib.firmatario_email = dati['email']
        lib.firmatario_telefono = _pulisci(dati.get('telefono'), 20)
        lib.firmatario_codice_fiscale = _pulisci(dati.get('codice_fiscale'), 16).upper()
        lib.minore_nome = _pulisci(dati.get('minore_nome'), 160) if tipo == Liberatoria.TIPO_MINORI else ''
        lib.minore_data_nascita = dati.get('minore_data_nascita') if tipo == Liberatoria.TIPO_MINORI else None
        lib.testo = imp.testo(tipo)
        lib.richiesta_da = user
        lib.stato = Liberatoria.STATO_DA_FIRMARE
        lib.metodo = Liberatoria.METODO_MANUALE
        lib.signer_url, lib.elefix_request_id, lib.ultimo_errore = '', '', ''
        lib.documento_firmato, lib.documento_firmato_tipo, lib.nota_verifica = None, '', ''
        lib.documento, posizione = genera_pdf(lib)
        lib.save()

    if not elefix.is_enabled():
        return lib, ''
    try:
        data = elefix.crea_richiesta(lib.documento, lib.firmatario_nome, lib.firmatario_cognome, lib.firmatario_email,
                                     lib.firmatario_telefono, lib.firmatario_codice_fiscale, lib.order_ref, posizione)
    except elefix.FirmaErrore as exc:
        lib.ultimo_errore = exc.detail
        lib.save(update_fields=['ultimo_errore', 'aggiornata_il'])
        return lib, exc.detail
    lib.metodo = Liberatoria.METODO_SES
    lib.stato = Liberatoria.STATO_INVIATA
    lib.elefix_request_id = str(data.get('request_id') or '')
    lib.signer_url = data.get('signer_url') or ''
    lib.ambiente = str(data.get('environment') or settings.SIGNATURE_ENVIRONMENT or '')[:12]
    lib.save()
    return lib, ''


def carica_firmata(lib, file, user):
    """Percorso manuale: copia firmata (PDF o foto), da verificare dallo staff."""
    if lib.stato == Liberatoria.STATO_FIRMATA:
        raise LiberatoriaErrore(409, 'gia_firmata', 'Liberatoria già firmata.')
    if file.size > MAX_UPLOAD:
        raise LiberatoriaErrore(400, 'file_troppo_grande', 'File troppo grande (massimo 10 MB).')
    contenuto = file.read()
    tipo = next((t for t, magic in TIPI_CARICABILI.items() if contenuto.startswith(magic)), None)
    if tipo is None:
        raise LiberatoriaErrore(400, 'formato_non_valido', 'Carica un PDF, un JPG o un PNG.')
    lib.documento_firmato = contenuto
    lib.documento_firmato_tipo = tipo
    lib.metodo = Liberatoria.METODO_MANUALE
    lib.stato = Liberatoria.STATO_CARICATA
    lib.nota_verifica = ''
    lib.save()
    return lib


def verifica(lib, approva, nota, user):
    if lib.stato != Liberatoria.STATO_CARICATA:
        raise LiberatoriaErrore(409, 'niente_da_verificare', 'Non c\'è una copia caricata da verificare.')
    lib.stato = Liberatoria.STATO_FIRMATA if approva else Liberatoria.STATO_RIFIUTATA
    lib.firmata_il = timezone.now() if approva else None
    lib.nota_verifica = (nota or '')[:300]
    lib.verificata_da = user
    lib.save()
    return lib


def _segna_firmata(lib, pdf_firmato, quando=None):
    lib.documento_firmato = pdf_firmato
    lib.documento_firmato_tipo = 'application/pdf'
    lib.stato = Liberatoria.STATO_FIRMATA
    lib.metodo = Liberatoria.METODO_SES
    lib.firmata_il = quando or timezone.now()
    lib.ultimo_errore = ''
    lib.save()


def applica_callback(data):
    """Callback §27.3: PDF firmato dentro il corpo. None se la richiesta non è nostra."""
    ref = str(data.get('order_ref') or '')
    request_id = str(data.get('request_id') or '')
    qs = Liberatoria.objects.select_for_update()
    with transaction.atomic():
        lib = qs.filter(elefix_request_id=request_id).first() if request_id else None
        if lib is None and ref.startswith('LIB-'):
            lib = qs.filter(public_id=ref[4:]).first() if _uuid(ref[4:]) else None
        if lib is None:
            return None
        if data.get('status') != 'signed' or not data.get('signed_pdf_b64'):
            lib.ultimo_errore = f'Esito della firma: {data.get("status") or "sconosciuto"}'
            lib.save(update_fields=['ultimo_errore', 'aggiornata_il'])
            return lib
        try:
            contenuto = base64.b64decode(data['signed_pdf_b64'], validate=True)
        except (ValueError, TypeError):
            raise LiberatoriaErrore(400, 'pdf_non_valido', 'PDF firmato non leggibile.')
        if not contenuto.startswith(b'%PDF'):
            raise LiberatoriaErrore(400, 'pdf_non_valido', 'PDF firmato non leggibile.')
        from django.utils.dateparse import parse_datetime
        _segna_firmata(lib, contenuto, parse_datetime(str(data.get('signed_at') or '')))
        return lib


def aggiorna(lib):
    """Pull §27.4: se la callback non è arrivata, chiede lo stato e scarica il PDF firmato."""
    if lib.stato != Liberatoria.STATO_INVIATA or not lib.elefix_request_id:
        return lib
    stato = elefix.stato_richiesta(lib.elefix_request_id)
    if stato.get('status') == 'signed':
        contenuto = elefix.scarica_firmato(lib.elefix_request_id)
        if contenuto:
            from django.utils.dateparse import parse_datetime
            _segna_firmata(lib, contenuto, parse_datetime(str(stato.get('signed_at') or '')))
    elif stato.get('status') == 'failed':
        lib.ultimo_errore = stato.get('error') or 'Firma non riuscita.'
        lib.stato = Liberatoria.STATO_DA_FIRMARE
        lib.save()
    return lib


def _uuid(value):
    import uuid
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


def eta(nascita, giorno=None):
    giorno = giorno or date.today()
    return giorno.year - nascita.year - ((giorno.month, giorno.day) < (nascita.month, nascita.day))
