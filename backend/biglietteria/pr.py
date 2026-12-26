"""Hook for the PR programme (link + personal discount code).

The programme is built elsewhere. The checkout calls `resolve_codice_pr` for every order
that carries a `codice_pr`; whatever it returns is applied to the order. Replace the body
of this function (or point BIGLIETTERIA_PR_RESOLVER at another callable) to plug it in.
"""
from dataclasses import dataclass

from django.conf import settings
from django.utils.module_loading import import_string


@dataclass
class PrResolution:
    # False = unknown or disabled code: the checkout refuses it with 400 `codice_pr_invalid`
    valid: bool
    # Stable id of the PR (saved on the order as `pr_reference`), e.g. "user:42"
    reference: str = ''
    # Discount on the order subtotal, in cents (0 = attribution only, no discount)
    discount_cents: int = 0
    message: str = ''


NESSUNO = PrResolution(valid=False, message='Codice PR non riconosciuto.')


def resolve_codice_pr(codice, evento, *, subtotal_cents=0, buyer=None):
    """Validate a PR code for an event. For now there is no PR programme: no code is valid.

    Contract for the implementation:
    - case-insensitive lookup of `codice` among the PR codes enabled for `evento`;
    - must not raise for unknown codes: return `NESSUNO`;
    - `discount_cents` must not exceed `subtotal_cents`;
    - self-purchase checks (buyer == PR) belong here too.
    """
    return NESSUNO


def resolve(codice, evento, *, subtotal_cents=0, buyer=None):
    path = getattr(settings, 'BIGLIETTERIA_PR_RESOLVER', '')
    func = import_string(path) if path else resolve_codice_pr
    result = func(codice, evento, subtotal_cents=subtotal_cents, buyer=buyer)
    if result.valid:
        result.discount_cents = max(0, min(int(result.discount_cents), subtotal_cents))
    return result
