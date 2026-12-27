"""Door check-in of the scanner API (biglietteria/views.py, scanner endpoints).

The valid -> used switch is a single conditional UPDATE: with several phones scanning the
same QR at once, exactly one wins.
"""
import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone

from api.models import Ticket

from .models import ScanLog


def parse_code(code):
    try:
        return uuid.UUID(str(code).strip())
    except (ValueError, AttributeError, TypeError):
        return None


def ticket_payload(ticket):
    fiscal = getattr(ticket, 'fiscal_title', None) if hasattr(ticket, 'fiscal_title') else None
    door = bool(ticket.order_id and ticket.order.is_door_booking)
    return {
        'ticket_code': str(ticket.ticket_code),
        'holder_name': ticket.display_holder_name,
        'category': ticket.category.name,
        'category_id': ticket.category_id,
        'status': ticket.status,
        'checked_in_at': ticket.checked_in_at.isoformat() if ticket.checked_in_at else None,
        'order_reference': ticket.order.reference if ticket.order_id else None,
        'fiscal_status': fiscal.status if fiscal else None,
        'fiscal_printed_at': fiscal.printed_at.isoformat() if fiscal and fiscal.printed_at else None,
        # Abbonamento Booking: prenotato senza pagamento online, si incassa alla porta
        'pagamento_ingresso': door,
        'da_pagare_cents': ticket.unit_price_cents if door else 0,
    }


def _find(event_id, code):
    parsed = parse_code(code)
    if parsed is None:
        return None, None
    ticket = (Ticket.objects.select_related('category', 'owner', 'order').filter(ticket_code=parsed).first())
    if ticket is None:
        return None, None
    if event_id is not None and ticket.category.event_id != int(event_id):
        return ticket, ScanLog.RESULT_WRONG_EVENT
    return ticket, None


def check_in(event_id, code, user, scanned_at=None, offline=False, device_id='', client_scan_id=''):
    """Check a ticket in. Returns a dict with `result` and, when known, `ticket`.

    result: ok | already_used | conflict | void | refunded | not_found | wrong_event.
    `conflict` = an offline scan of a ticket that had already entered from another device
    (two people got in on the same QR). The first entry time is kept.
    """
    scanned_at = scanned_at or timezone.now()
    device_id = (device_id or '')[:100]
    client_scan_id = (client_scan_id or '')[:100]

    if client_scan_id:
        previous = ScanLog.objects.filter(device_id=device_id, client_scan_id=client_scan_id).select_related('ticket').first()
        if previous is not None:
            if event_id is None or previous.event_id == int(event_id):
                # Same scan sent again (sync retried): answer as the first time
                return _response(previous.result, previous.ticket, replay=True)
            # Same id already used on another event: never answer with that event's ticket.
            # Treated as a new scan without id (logged normally, the id is unique per device).
            client_scan_id = ''

    ticket, problem = _find(event_id, code)
    if ticket is None:
        result = ScanLog.RESULT_NOT_FOUND
    elif problem:
        result = problem
    elif ticket.status == Ticket.STATUS_VOID:
        result = ScanLog.RESULT_VOID
    elif ticket.status == Ticket.STATUS_REFUNDED:
        result = ScanLog.RESULT_REFUNDED
    else:
        updated = Ticket.objects.filter(pk=ticket.pk, status=Ticket.STATUS_VALID).update(
            status=Ticket.STATUS_USED, is_checked_in=True, checked_in_at=scanned_at, checked_in_by=user,
            updated_at=timezone.now(),
        )
        if updated:
            result = ScanLog.RESULT_OK
        else:
            result = ScanLog.RESULT_CONFLICT if offline else ScanLog.RESULT_ALREADY_USED
            if offline:
                # Keep the time of the real first entry
                Ticket.objects.filter(pk=ticket.pk, checked_in_at__gt=scanned_at).update(checked_in_at=scanned_at)
        ticket.refresh_from_db()

    log_event_id = event_id if event_id is not None else (ticket.category.event_id if ticket else None)
    if log_event_id is not None:
        try:
            with transaction.atomic():
                ScanLog.objects.create(
                    event_id=log_event_id, ticket=ticket if result != ScanLog.RESULT_WRONG_EVENT else None,
                    code=str(code)[:100], result=result, scanned_at=scanned_at, offline=offline,
                    device_id=device_id, client_scan_id=client_scan_id, user=user,
                )
        except IntegrityError:
            pass  # the same client_scan_id raced in: the first one is logged
    return _response(result, ticket if result != ScanLog.RESULT_WRONG_EVENT else None)


def _response(result, ticket, replay=False):
    data = {'result': result, 'ok': result == ScanLog.RESULT_OK}
    if replay:
        data['replay'] = True
    if ticket is not None:
        data['ticket'] = ticket_payload(ticket)
        if result in (ScanLog.RESULT_ALREADY_USED, ScanLog.RESULT_CONFLICT):
            data['first_checked_in_at'] = data['ticket']['checked_in_at']
    return data
