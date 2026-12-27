"""Verifica dell'asserzione d'identità firmata da ELEFIX (guida §29.6).

Formato ``<b64url(json)>:<b64url(hmac_sha256)>``, firmata con ``ELEFIX_INSTANCE_AUTH_TOKEN``.
Vale 5 minuti. Speculare a ``apps/social_auth/assertion.py`` di ELEFIX.
"""
import base64
import hashlib
import hmac
import json
import time

TTL_SECONDI = 300


def _b64url_decode(s):
    return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))


def verifica(token, *, segreto, ttl=TTL_SECONDI):
    """Il payload dell'asserzione se firma e scadenza tornano, altrimenti None."""
    if not token or not segreto or ":" not in token:
        return None
    raw_b64, mac_b64 = token.split(":", 1)
    atteso = hmac.new(segreto.encode(), raw_b64.encode(), hashlib.sha256).digest()
    try:
        fornito = _b64url_decode(mac_b64)
    except (ValueError, TypeError):
        return None
    if not hmac.compare_digest(atteso, fornito):
        return None
    try:
        payload = json.loads(_b64url_decode(raw_b64).decode())
    except (ValueError, TypeError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    ts = payload.get("ts", 0)
    if not isinstance(ts, (int, float)) or isinstance(ts, bool) or abs(time.time() - ts) > ttl:
        return None
    return payload
