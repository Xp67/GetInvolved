"""Messaggi WhatsApp in arrivo, inoltrati da ELEFIX (guida §18.5).

Percorso fisso del contratto: ``POST /api/v1/chat/whatsapp/inbound/``. L'URL è pubblico:
prima di leggere il corpo si controllano dimensione, token e firma HMAC
(``X-Elefix-Signature``, stesso schema dei pagamenti). Ordine dei controlli come chiede
§24.9: un budget per IP sui *fallimenti* di autenticazione prima dell'HMAC, il tetto della
dimensione prima di leggere il corpo.

Cosa ne facciamo: dedup per ``message.id`` (Meta ritenta) e revoca del consenso se la
persona risponde STOP. Il resto si salva corto, per lo staff, e si risponde 200.
"""
import hashlib
import json
import logging

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from biglietteria.webhooks import BodyTooLarge, _read_body

from . import whatsapp
from .models import ContattoWhatsApp, MessaggioWhatsApp

logger = logging.getLogger(__name__)

PAROLE_STOP = {"stop", "basta", "annulla", "disiscrivimi", "cancellami", "unsubscribe"}
FALLIMENTI_PER_IP = 20  # in 10 minuti
FINESTRA_FALLIMENTI = 600


def _chiave_fallimenti(request):
    ip = request.META.get("REMOTE_ADDR") or ""
    if not ip:
        return None
    return "comunicazione:wa_inbound_ko:" + hashlib.sha256(ip.encode()).hexdigest()[:32]


def _utente_del_numero(da):
    cifre = "".join(ch for ch in str(da or "") if ch.isdigit())
    if not cifre:
        return None, ""
    numero = "+" + cifre  # Meta manda il numero senza "+" (393331112222)
    c = ContattoWhatsApp.objects.filter(numero=numero).select_related("user").first()
    return (c.user if c else None), numero


@csrf_exempt
@require_POST
def whatsapp_inbound(request):
    chiave = _chiave_fallimenti(request)
    if chiave and (cache.get(chiave) or 0) >= FALLIMENTI_PER_IP:
        return HttpResponse(status=429)
    try:
        body = _read_body(request)
    except BodyTooLarge:
        return HttpResponse(status=413)
    if not whatsapp.firma_valida(body, request.headers.get("X-Elefix-Auth-Token", ""),
                                 request.headers.get("X-Elefix-Signature", "")):
        if chiave:
            try:
                cache.add(chiave, 0, FINESTRA_FALLIMENTI)
                cache.incr(chiave)
            except ValueError:
                pass
        return HttpResponse(status=403)
    try:
        data = json.loads(body)
    except ValueError:
        return HttpResponse(status=400)
    msg = data.get("message") if isinstance(data, dict) else None
    if not isinstance(msg, dict) or not msg.get("id"):
        return JsonResponse({"ok": True, "ignored": True})

    testo = ""
    if msg.get("type") == "text":
        testo = str((msg.get("text") or {}).get("body") or "")
    elif msg.get("type") == "button":
        testo = str((msg.get("button") or {}).get("text") or "")
    user, numero = _utente_del_numero(msg.get("from"))
    revoca = testo.strip().lower().strip(".!") in PAROLE_STOP
    try:
        with transaction.atomic():
            MessaggioWhatsApp.objects.create(wa_message_id=str(msg["id"])[:120], numero=numero[:20],
                                             testo=testo[:500], user=user, revoca=revoca)
            if revoca and user is not None:
                ContattoWhatsApp.objects.filter(user=user, revocato_il__isnull=True).update(revocato_il=timezone.now())
    except IntegrityError:
        return JsonResponse({"ok": True, "duplicate": True})
    return JsonResponse({"ok": True})
