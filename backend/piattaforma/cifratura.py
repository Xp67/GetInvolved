"""Cifratura del refresh_token di Google Business (contratto ELEFIX §21.4.A).

Fernet con una chiave derivata da ``SECRET_KEY`` (fissa per tutta la vita dell'istanza
ELEFIX, contratto runtime). Se la ``SECRET_KEY`` cambiasse il token non si leggerebbe
più: basta ricollegare Google dal pannello.
"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def _fernet() -> Fernet:
    digest = hashlib.sha256(b"getinvolved:google-business:" + settings.SECRET_KEY.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def cifra(testo: str) -> str:
    return _fernet().encrypt(testo.encode()).decode()


def decifra(cifrato: str) -> str | None:
    """None se il testo non si decifra (chiave cambiata, dato rovinato)."""
    try:
        return _fernet().decrypt(cifrato.encode()).decode()
    except (InvalidToken, ValueError):
        return None
