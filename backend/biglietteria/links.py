"""Signed links sent by email: whoever has the link can download the order's PDF or open
the Wallet pass, without logging in. Signed with SECRET_KEY, they expire after
BIGLIETTERIA_LINK_MAX_AGE_DAYS."""
from django.conf import settings
from django.core import signing

PDF_SALT = 'biglietteria.order-pdf'
WALLET_SALT = 'biglietteria.wallet'


def _max_age():
    return settings.BIGLIETTERIA_LINK_MAX_AGE_DAYS * 24 * 3600


def order_pdf_token(order):
    return signing.dumps(str(order.public_id), salt=PDF_SALT, compress=True)


def read_order_pdf_token(token):
    return signing.loads(token, salt=PDF_SALT, max_age=_max_age())


def wallet_token(ticket):
    return signing.dumps(str(ticket.ticket_code), salt=WALLET_SALT, compress=True)


def read_wallet_token(token):
    return signing.loads(token, salt=WALLET_SALT, max_age=_max_age())


def order_pdf_url(order):
    return f'{settings.BACKEND_PUBLIC_URL}/api/biglietteria/links/pdf/{order_pdf_token(order)}/'


def wallet_url(ticket):
    return f'{settings.BACKEND_PUBLIC_URL}/api/biglietteria/links/wallet/{wallet_token(ticket)}/'


def order_page_url(order):
    return f'{settings.FRONTEND_URL}/ordini/{order.public_id}'
