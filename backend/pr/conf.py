"""Settings of the PR programme.

Defaults live here; the ``PR`` dict in settings.py can override any of them
(see the ``# --- programma PR ---`` block).
"""
from django.conf import settings

DEFAULTS = {
    # Version of the PR rules ("regolamento PR") the user accepts when joining.
    # Bump it when the text changes: the dashboard asks to accept the new one.
    'TERMS_VERSION': '2027-bozza-1',
    # Personal code: allowed length (letters and digits only).
    'CODE_MIN_LENGTH': 4,
    'CODE_MAX_LENGTH': 15,
    # How many times a PR can change the code (the automatic one does not count).
    'CODE_MAX_CHANGES': 3,
    # Extra reserved roots (on top of codes.RESERVED_ROOTS), uppercase.
    'EXTRA_RESERVED': [],
    # Commissions become payable this many days after the event date
    # (rimborsi chiusi). See the spec: "si paga dopo la festa".
    'PAYOUT_HOLD_DAYS': 14,
    # A PR can ask to be paid (and is asked for fiscal code and IBAN) only above this.
    'PAYOUT_THRESHOLD_CENTS': 2000,
    # Positions returned by the leaderboard.
    'LEADERBOARD_SIZE': 20,
    # Rate limits (DRF format).
    'RATES': {
        'validate_ip': '30/min',
        'validate_user': '30/min',
        'click_ip': '60/min',
        'code_change_user': '10/hour',
    },
}


def value(key):
    custom = getattr(settings, 'PR', {}) or {}
    if key == 'RATES':
        return {**DEFAULTS['RATES'], **custom.get('RATES', {})}
    return custom.get(key, DEFAULTS[key])
