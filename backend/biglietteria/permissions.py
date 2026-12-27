"""Who can do what, on top of api.permission_registry.

The event organizer and super admins can always act on their event. Other users need
tickets.manage (everything) or the specific ticketing permission.
"""
from api.permission_registry import Perms


def _allowed(user, event, codename):
    if not user or not user.is_authenticated:
        return False
    if user.is_super_admin or event.organizer_id == user.id:
        return True
    return user.has_app_permission(Perms.TICKETS_MANAGE) or user.has_app_permission(codename)


def can_scan(user, event):
    return _allowed(user, event, Perms.TICKETS_SCAN)


def can_refund(user, event):
    return _allowed(user, event, Perms.TICKETS_REFUND)


def can_view_sales(user, event):
    return _allowed(user, event, Perms.TICKETS_SALES_VIEW)
