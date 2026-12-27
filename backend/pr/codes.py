"""Personal PR codes: form, reserved words, uniqueness (case-insensitive).

A PR's current code is ``User.affiliate_code`` (the existing affiliation code, already
unique and uppercase). Every code a PR ever had is kept in ``PrCode``: old codes stay
blocked so nobody else can take them.
"""
import re

from giochi.nickname import e_offensivo

from .conf import value

# Codes that look official or use brand names. Matched as substrings of the
# normalised code ("FREE10", "STAFFMARCO" are refused too).
# TODO: extend the brand list with whoever runs marketing (sponsors, venue, artists).
RESERVED_ROOTS = (
    'STAFF', 'ADMIN', 'FREE', 'OMAGGIO', 'GRATIS', 'SCONTO', 'PROMO', 'UFFICIAL', 'OFFICIAL',
    'BUSTHORROR', 'GETINVOLV', 'ELEFIX', 'SIAE', 'BIGLIETTER', 'TICKET', 'MODERAT', 'ORGANIZZ',
    'SUPPORT', 'ASSISTENZ', 'HALLOWEEN', 'RIMBORS', 'REFUND', 'STRIPE', 'SYSTEM', 'SISTEMA',
)

_FORM = re.compile(r'^[A-Z0-9]+$')


def normalize(code):
    """Uppercase, no spaces around. Comparisons always use this form."""
    return str(code or '').strip().upper()


def format_error(code):
    """None if the code is acceptable on its own (not checking uniqueness), else the reason."""
    lo, hi = value('CODE_MIN_LENGTH'), value('CODE_MAX_LENGTH')
    if not _FORM.match(code or ''):
        return 'Usa solo lettere e numeri, senza spazi né accenti.'
    if not lo <= len(code) <= hi:
        return f'Il codice deve avere da {lo} a {hi} caratteri.'
    roots = RESERVED_ROOTS + tuple(normalize(r) for r in value('EXTRA_RESERVED'))
    if any(root in code for root in roots):
        return 'Questo codice è riservato: scegline un altro.'
    if e_offensivo(code):
        return 'Questo codice non è ammesso.'
    return None


def is_well_formed(code):
    """Cheap check before any database lookup (the validate endpoint uses it)."""
    return bool(_FORM.match(code or '')) and len(code) <= 30
