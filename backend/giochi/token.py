"""Token di partita: firmati con SECRET_KEY, a scadenza, legati a una partita aperta dal server.

La firma impedisce di inventarli; la scadenza è sia nella firma (max_age) sia nel
database (``Partita.scade_il``); l'uso singolo lo garantisce lo stato della partita.
"""

from django.core import signing

from .conf import valore


class TokenNonValido(Exception):
    pass


class TokenScaduto(Exception):
    pass


def firma(partita):
    return signing.dumps({"p": partita.pk, "t": partita.token_id.hex}, salt=valore("SALE_TOKEN"))


def leggi(token, max_age):
    """Ritorna ``(id_partita, token_id_hex)``. Solleva TokenScaduto o TokenNonValido."""
    if not isinstance(token, str) or not token or len(token) > 500:
        raise TokenNonValido()
    try:
        dati = signing.loads(token, salt=valore("SALE_TOKEN"), max_age=max_age)
    except signing.SignatureExpired as e:
        raise TokenScaduto() from e
    except signing.BadSignature as e:
        raise TokenNonValido() from e
    if not isinstance(dati, dict) or not isinstance(dati.get("p"), int) or not isinstance(dati.get("t"), str):
        raise TokenNonValido()
    return dati["p"], dati["t"]


def leggi_senza_scadenza(token):
    """Solo per sapere a che partita si riferisce un token già scaduto."""
    return leggi(token, max_age=None)
