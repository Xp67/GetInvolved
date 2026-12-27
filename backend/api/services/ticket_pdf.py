from io import BytesIO
import os

from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
import qrcode
from qrcode.constants import ERROR_CORRECT_M


STATUS_STAMP = {
    'void': 'ANNULLATO',
    'refunded': 'RIMBORSATO',
}


def _qr_png(data):
    # Large modules and a 4-module quiet zone: scans well from a phone screen at low brightness
    qr = qrcode.QRCode(error_correction=ERROR_CORRECT_M, box_size=16, border=4)
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    stream = BytesIO()
    img.save(stream, format="PNG")
    stream.seek(0)
    return stream


def _colors(hex_value):
    try:
        hex_c = (hex_value or '#6200EA').lstrip('#')
        if len(hex_c) == 3:
            hex_c = hex_c[0] * 2 + hex_c[1] * 2 + hex_c[2] * 2
        r, g, b = tuple(int(hex_c[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
        primary = colors.Color(r, g, b)
        contrast = colors.black if (r * 0.299 + g * 0.587 + b * 0.114) > 0.73 else colors.white
        return primary, contrast
    except Exception:
        return colors.HexColor('#6200EA'), colors.white


def _fit(text, limit):
    text = text or ''
    return text if len(text) <= limit else text[:limit - 3] + '...'


def _when(ticket):
    event = ticket.category.event
    if not event.date:
        return 'Data da definire'
    when = event.date.strftime('%d/%m/%Y')
    if event.start_time:
        when += f" ore {event.start_time.strftime('%H:%M')}"
        if event.end_time:
            when += f" - {event.end_time.strftime('%H:%M')}"
    return when


def _price(ticket):
    cents = getattr(ticket, 'unit_price_cents', None)
    if cents is None or (cents == 0 and not getattr(ticket, 'order_id', None)):
        amount = float(ticket.category.price)
    else:
        amount = cents / 100
    return f"€ {amount:.2f}".replace('.', ',') if amount > 0 else "GRATIS"


def _holder(ticket):
    name = getattr(ticket, 'holder_name', '')
    if name:
        return name
    return f"{ticket.owner.first_name} {ticket.owner.last_name}".strip() or ticket.owner.username


def draw_ticket_page(p, ticket):
    """One A4 page: event, date and time, address, holder, band, price and a large QR."""
    event = ticket.category.event
    width, height = A4
    primary, contrast = _colors(ticket.category.card_bg_color)
    margin = 1.5 * cm

    # Header band
    band_h = 3.2 * cm
    p.setFillColor(primary)
    p.rect(0, height - band_h, width, band_h, fill=1, stroke=0)
    p.setFillColor(contrast)
    p.setFont("Helvetica-Bold", 14)
    p.drawString(margin, height - 1.3 * cm, "E-TICKET")
    p.setFont("Helvetica", 11)
    p.drawRightString(width - margin, height - 1.3 * cm, "GetInvolved")
    p.setFont("Helvetica-Bold", 22)
    p.drawString(margin, height - 2.5 * cm, _fit(event.title, 38))

    # Event details
    y = height - band_h - 1.2 * cm
    for label, value in (
        ("DATA E ORA", _when(ticket)),
        ("LUOGO", _fit(event.location or 'Da definire', 70)),
    ):
        p.setFillColor(colors.HexColor('#555555'))
        p.setFont("Helvetica-Bold", 10)
        p.drawString(margin, y, label)
        p.setFillColor(colors.black)
        p.setFont("Helvetica", 14)
        p.drawString(margin, y - 0.6 * cm, value)
        y -= 1.6 * cm

    # QR: 10 cm, black on white, centred
    qr_size = 10 * cm
    qr_y = y - qr_size - 0.2 * cm
    p.drawImage(ImageReader(_qr_png(str(ticket.ticket_code))), (width - qr_size) / 2, qr_y,
                width=qr_size, height=qr_size)
    p.setFont("Courier-Bold", 10)
    p.drawCentredString(width / 2, qr_y - 0.4 * cm, str(ticket.ticket_code))

    # Holder, band, price
    y = qr_y - 1.6 * cm
    p.setFillColor(colors.HexColor('#555555'))
    p.setFont("Helvetica-Bold", 10)
    p.drawString(margin, y, "TITOLARE")
    p.drawString(margin + 9 * cm, y, "TIPOLOGIA")
    p.drawRightString(width - margin, y, "PREZZO")
    p.setFillColor(colors.black)
    p.setFont("Helvetica-Bold", 16)
    p.drawString(margin, y - 0.7 * cm, _fit(_holder(ticket), 28))
    p.drawString(margin + 9 * cm, y - 0.7 * cm, _fit(ticket.category.name, 18))
    p.drawRightString(width - margin, y - 0.7 * cm, _price(ticket))

    order = getattr(ticket, 'order', None)
    if order is not None:
        p.setFont("Helvetica", 9)
        p.setFillColor(colors.HexColor('#555555'))
        p.drawString(margin, y - 1.4 * cm, f"Ordine {order.reference}")

    # Logo
    logo = None
    if ticket.category.logo:
        logo = ticket.category.logo.path
    elif event.organizer_logo:
        logo = event.organizer_logo.path
    if logo and os.path.exists(logo):
        try:
            p.drawImage(logo, width - margin - 2.5 * cm, 1.8 * cm, width=2.5 * cm, height=2.5 * cm,
                        preserveAspectRatio=True, anchor='se', mask='auto')
        except Exception:
            pass

    # Footer
    p.setFont("Helvetica", 9)
    p.setFillColor(colors.HexColor('#555555'))
    p.drawString(margin, 1.5 * cm, "Biglietto personale. Il QR vale per un solo ingresso: non condividerlo.")
    if event.ticket_clauses:
        p.drawString(margin, 1.0 * cm, _fit(event.ticket_clauses.replace('\n', ' '), 110))

    stamp = STATUS_STAMP.get(getattr(ticket, 'status', ''))
    if stamp:
        p.saveState()
        p.setFillColor(colors.Color(0.85, 0, 0, alpha=0.8))
        p.setFont("Helvetica-Bold", 64)
        p.translate(width / 2, height / 2)
        p.rotate(30)
        p.drawCentredString(0, 0, stamp)
        p.restoreState()


class TicketNotValid(Exception):
    """Refunded or cancelled ticket: no PDF, it must never look valid."""


def generate_tickets_pdf(tickets) -> BytesIO:
    """A PDF with one page per ticket. Only valid or used tickets: a refunded or
    cancelled ticket is never drawn (its QR would look like a good one)."""
    from api.models import Ticket

    tickets = [t for t in tickets if t.status in Ticket.ACTIVE_STATUSES]
    if not tickets:
        raise TicketNotValid('nessun biglietto valido')
    buffer = BytesIO()
    p = canvas.Canvas(buffer, pagesize=A4)
    p.setTitle("Biglietti")
    for ticket in tickets:
        draw_ticket_page(p, ticket)
        p.showPage()
    p.save()
    buffer.seek(0)
    return buffer


def generate_ticket_pdf(ticket) -> BytesIO:
    """Generate a PDF ticket and return a BytesIO buffer ready to be served."""
    return generate_tickets_pdf([ticket])
