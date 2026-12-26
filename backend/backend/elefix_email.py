"""Backend email Django che spedisce tramite il broker email di ELEFIX.

ELEFIX custodisce la chiave del provider e spedisce dal proprio dominio
verificato: l'app manda soggetto, testo, HTML e allegati a

    POST {ELEFIX_BASE_URL}/api/v1/mailer/instances/{ELEFIX_INSTANCE_SLUG}/send/

con l'header ``X-Elefix-Auth-Token`` (guida prodotti ELEFIX, §22).

È una versione ridotta del client ufficiale ``elefix-email`` (cartella
``clients/email/python`` del repo ELEFIX), che sta in un repo privato e non si
installa da dentro il build dell'immagine. Comportamento identico per le
email ``account``.

Categorie:
- ``account`` (default): biglietti, conferme d'ordine, reset password. Sempre
  consentite, gratuite.
- ``notification``: promemoria e cortesie. Richiedono l'add-on "Servizio
  email"; si chiede con l'header ``X-Elefix-Email-Category: notification``
  sull'``EmailMessage``. Senza add-on ELEFIX risponde 403 ``addon_required``:
  chi invia deve trattarlo come stato di business, non come errore.
"""
from __future__ import annotations

import base64
import logging
from email.utils import parseaddr

import requests
from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

log = logging.getLogger(__name__)

CATEGORY_HEADER = "X-Elefix-Email-Category"
TIMEOUT = (5, 30)


class ElefixEmailError(Exception):
    def __init__(self, message: str, status_code: int = 0, code: str = "", body: dict | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.body = body or {}


def send_url() -> str:
    return f"{settings.ELEFIX_BASE_URL}/api/v1/mailer/instances/{settings.ELEFIX_INSTANCE_SLUG}/send/"


def build_payload(message) -> dict:
    html = ""
    for content, mimetype in getattr(message, "alternatives", None) or []:
        if mimetype == "text/html":
            html = content
            break
    from_name, _addr = parseaddr(message.from_email or "")
    reply_to = (message.reply_to or [""])[0] if getattr(message, "reply_to", None) else ""
    headers = getattr(message, "extra_headers", None) or {}
    payload: dict = {
        "to": list(message.to or []),
        "subject": message.subject or "",
        "category": headers.get(CATEGORY_HEADER, "account"),
    }
    if message.body:
        payload["text"] = message.body
    if html:
        payload["html"] = html
    if from_name:
        payload["from_name"] = from_name
    if reply_to:
        payload["reply_to"] = reply_to
    if message.cc:
        payload["cc"] = list(message.cc)
    if message.bcc:
        payload["bcc"] = list(message.bcc)
    attachments = []
    for att in getattr(message, "attachments", None) or []:
        if isinstance(att, (tuple, list)) and len(att) == 3:
            filename, content, mimetype = att
            if isinstance(content, str):
                content = content.encode("utf-8")
            attachments.append({
                "filename": filename or "allegato",
                "content_type": mimetype or "application/octet-stream",
                "content_base64": base64.b64encode(content).decode("ascii"),
            })
        else:
            log.warning("ElefixEmailBackend: allegato non in forma (nome, contenuto, tipo) ignorato")
    if attachments:
        payload["attachments"] = attachments
    return payload


class ElefixEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages) -> int:
        sent = 0
        for message in email_messages or []:
            try:
                self._send_one(message)
                sent += 1
            except Exception:  # noqa: BLE001
                if not self.fail_silently:
                    raise
                log.exception("ElefixEmailBackend: invio fallito")
        return sent

    def _send_one(self, message) -> dict:
        try:
            resp = requests.post(
                send_url(),
                json=build_payload(message),
                headers={"X-Elefix-Auth-Token": settings.ELEFIX_INSTANCE_AUTH_TOKEN},
                timeout=TIMEOUT,
            )
        except requests.RequestException as exc:
            raise ElefixEmailError(f"ELEFIX irraggiungibile: {exc}") from exc
        try:
            body = resp.json() if resp.content else {}
        except ValueError:
            body = {"detail": resp.text[:500]}
        if 200 <= resp.status_code < 300:
            return body
        raise ElefixEmailError(
            body.get("detail") or f"HTTP {resp.status_code}",
            status_code=resp.status_code,
            code=body.get("code", ""),
            body=body,
        )
