"""Hook for the PR programme (link + personal discount code).

The programme lives in the `pr` app (docs/PROGRAMMA_PR.md). The checkout calls
`resolve_codice_pr` for every order that carries a `codice_pr`; whatever it returns is
applied to the order. BIGLIETTERIA_PR_RESOLVER can point at another callable.
The other hooks tell the PR app when tickets are issued (commission accrued) and when
they are refunded or voided (commission reversed).
"""
import inspect
from dataclasses import dataclass

from django.apps import apps
from django.conf import settings
from django.utils.module_loading import import_string


@dataclass
class PrResolution:
    # False = unknown or disabled code: the checkout refuses it with 400 `codice_pr_invalid`
    valid: bool
    # Stable id of the PR (saved on the order as `pr_reference`), e.g. "pr:42"
    reference: str = ''
    # Discount on the order subtotal, in cents (0 = attribution only, no discount)
    discount_cents: int = 0
    message: str = ''
    # Why the code is not valid: not_found | inactive | not_applicable | own_code
    reason: str = ''


NESSUNO = PrResolution(valid=False, message='Codice PR non riconosciuto.', reason='not_found')


def _enabled():
    return apps.is_installed('pr')


def resolve_codice_pr(codice, evento, *, subtotal_cents=0, buyer=None, lines=None):
    """Validate a PR code for an event.

    Contract:
    - case-insensitive lookup of `codice` among the PR codes enabled for `evento`;
    - must not raise for unknown codes: return an invalid resolution;
    - `discount_cents` must not exceed `subtotal_cents`;
    - `lines` = [(TicketCategory, quantity), ...] of the order (discount by price band);
    - self-purchase checks (buyer == PR) belong here too.
    """
    if not _enabled():
        return NESSUNO
    from pr.services import resolve_codice_pr as resolve_pr
    return resolve_pr(codice, evento, subtotal_cents=subtotal_cents, buyer=buyer, lines=lines)


def _accepts_lines(func):
    # Resolvers written for the first version of the hook have no `lines` argument
    try:
        params = inspect.signature(func).parameters.values()
    except (TypeError, ValueError):
        return False
    return any(p.name == 'lines' or p.kind == p.VAR_KEYWORD for p in params)


def resolve(codice, evento, *, subtotal_cents=0, buyer=None, lines=None):
    path = getattr(settings, 'BIGLIETTERIA_PR_RESOLVER', '')
    func = import_string(path) if path else resolve_codice_pr
    kwargs = {'subtotal_cents': subtotal_cents, 'buyer': buyer}
    if _accepts_lines(func):
        kwargs['lines'] = lines
    result = func(codice, evento, **kwargs)
    if result.valid:
        result.discount_cents = max(0, min(int(result.discount_cents), subtotal_cents))
    return result


def discount_categories(order):
    """Ids of the categories whose tickets share the order discount (None = all tickets)."""
    if not order.discount_cents or not order.pr_reference or not _enabled():
        return None
    from pr.services import discount_categories as categories
    return categories(order)


def on_tickets_issued(order, tickets):
    """Payment confirmed: the sale is attributed to the PR and the commission accrues."""
    if not order.pr_reference or not _enabled():
        return
    from pr.services import on_tickets_issued as issued
    issued(order, tickets)


def on_tickets_cancelled(tickets):
    """Tickets refunded or voided: their commission is reversed."""
    if not _enabled():
        return
    from pr.services import on_tickets_cancelled as cancelled
    cancelled(tickets)
