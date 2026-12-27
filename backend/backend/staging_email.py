"""Email sullo staging ELEFIX: solo a indirizzi di prova (guida prodotti ELEFIX §36.4).

Con ``ELEFIX_ENVIRONMENT=staging`` nessuna email deve arrivare a persone vere:
lo staging può avere una copia (anonimizzata) dei dati della produzione.
``settings.py`` mette questo backend davanti a quello vero
(``STAGING_EMAIL_INNER_BACKEND``: broker ELEFIX, SMTP o console) solo sullo
staging. Passano gli indirizzi in ``STAGING_EMAIL_ALLOWLIST`` e quelli
``@example.test`` (gli indirizzi scritti da ``elefix_anonymize``); gli altri
destinatari si tolgono, cc e bcc sempre. Un'email senza destinatari rimasti
non parte e lascia una riga nel log.

La coda dei biglietti (``biglietteria/outbox.py``) applica la stessa regola per
conto suo e segna le email scartate come saltate: qui passa ciò che la coda ha
già ammesso, quindi i due filtri non si contraddicono.
"""
from __future__ import annotations

import logging

from django.conf import settings
from django.core.mail import get_connection
from django.core.mail.backends.base import BaseEmailBackend

log = logging.getLogger(__name__)

TEST_DOMAIN = "@example.test"


def allowed(address: str) -> bool:
    address = (address or "").strip().lower()
    if not address:
        return False
    # "Nome <a@b.c>" -> a@b.c
    if "<" in address and address.endswith(">"):
        address = address.rsplit("<", 1)[1][:-1].strip()
    allowlist = {a.lower() for a in getattr(settings, "STAGING_EMAIL_ALLOWLIST", [])}
    return address in allowlist or address.endswith(TEST_DOMAIN)


class StagingAllowlistBackend(BaseEmailBackend):
    def __init__(self, fail_silently: bool = False, **kwargs):
        super().__init__(fail_silently=fail_silently)
        self._kwargs = kwargs

    def send_messages(self, email_messages) -> int:
        kept = []
        for message in email_messages or []:
            message.to = [a for a in (message.to or []) if allowed(a)]
            message.cc, message.bcc = [], []
            if message.to:
                kept.append(message)
            else:
                log.info("staging: email non inviata (nessun destinatario di prova): %s", message.subject)
        if not kept:
            return 0
        inner = get_connection(
            settings.STAGING_EMAIL_INNER_BACKEND, fail_silently=self.fail_silently, **self._kwargs
        )
        return inner.send_messages(kept)
