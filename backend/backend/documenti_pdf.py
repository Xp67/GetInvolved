"""PDF di testo degli add-on documenti: documento di cortesia della fattura e liberatorie.

reportlab (già usato per i biglietti, ``api/services/ticket_pdf.py``) con i flowable di
platypus, che vanno a capo da soli. Solo font standard: niente file di font nel container.
"""
from __future__ import annotations

from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

_base = getSampleStyleSheet()
STILI = {
    'titolo': ParagraphStyle('titolo', parent=_base['Title'], fontName='Helvetica-Bold', fontSize=16, leading=20,
                             alignment=0, spaceAfter=6),
    'avviso': ParagraphStyle('avviso', parent=_base['Normal'], fontName='Helvetica-Bold', fontSize=10, leading=13,
                             textColor=colors.HexColor('#b3302f'), spaceAfter=8),
    'testo': ParagraphStyle('testo', parent=_base['Normal'], fontName='Helvetica', fontSize=10, leading=14, spaceAfter=6),
    'piccolo': ParagraphStyle('piccolo', parent=_base['Normal'], fontName='Helvetica', fontSize=8, leading=11,
                              textColor=colors.HexColor('#555555')),
    'etichetta': ParagraphStyle('etichetta', parent=_base['Normal'], fontName='Helvetica-Bold', fontSize=9, leading=12,
                                textColor=colors.HexColor('#555555')),
}


def p(testo, stile='testo'):
    """Paragrafo da testo semplice: niente markup dall'esterno, gli a capo restano."""
    return Paragraph(escape(str(testo or '')).replace('\n', '<br/>'), STILI[stile])


def tabella(righe, larghezze=None, intestazione=True):
    t = Table(righe, colWidths=larghezze, hAlign='LEFT')
    stile = [
        ('FONT', (0, 0), (-1, -1), 'Helvetica', 9),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LINEBELOW', (0, 0), (-1, -1), 0.25, colors.HexColor('#cccccc')),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]
    if intestazione:
        stile.append(('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', 9))
    t.setStyle(TableStyle(stile))
    return t


def costruisci(flowables, titolo='Documento') -> bytes:
    buf = BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=2 * cm,
                            bottomMargin=2 * cm, title=titolo)
    doc.build(list(flowables))
    return buf.getvalue()


def spazio(h=0.4):
    return Spacer(1, h * cm)


def euro(cents) -> str:
    return f'€ {cents / 100:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
