"""Scaricare i PDF dei biglietti dentro le app (guida §26.14-bis e §31.5).

Il sito parla a DRF con ``Authorization: Bearer``: una navigazione, il DownloadManager di
Android o WebView2 non possono mandare quell'header. Dentro l'app quindi il sito chiede con
la fetch autenticata un link firmato che vale 5 minuti e poi ci naviga sopra: la risposta è
un ``attachment`` che il guscio intercetta e apre. Nel browser non cambia niente.
"""
from django.core import signing
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Ticket
from api.permissions import can_access_ticket
from biglietteria.models import Order

SALE = "comunicazione.pdf-app"
SCADENZA_SECONDI = 300


def firma(tipo, ident):
    return signing.TimestampSigner(salt=SALE).sign(f"{tipo}:{ident}")


def leggi(token):
    try:
        tipo, _, ident = signing.TimestampSigner(salt=SALE).unsign(token, max_age=SCADENZA_SECONDI).partition(":")
        return tipo, ident
    except signing.BadSignature:
        return None, None


class LinkPdfView(APIView):
    """POST /api/comunicazione/app/link-pdf/ {ordine: <uuid>} oppure {biglietto: <id>} → {url}."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.data.get("ordine"):
            order = get_object_or_404(Order, public_id=str(request.data["ordine"]), buyer=request.user)
            token = firma("o", order.public_id)
        elif str(request.data.get("biglietto") or "").isdigit():
            ticket = get_object_or_404(Ticket, pk=int(request.data["biglietto"]))
            if not can_access_ticket(request.user, ticket):
                return Response({"detail": "Permesso negato."}, status=403)
            token = firma("t", ticket.pk)
        else:
            return Response({"detail": "Serve ordine o biglietto."}, status=400)
        return Response({"url": f"/api/comunicazione/app/pdf/{token}/", "scade_in": SCADENZA_SECONDI})


def _testo(msg, status):
    return HttpResponse(msg, status=status, content_type="text/plain; charset=utf-8")


class PdfFirmatoView(APIView):
    """GET /api/comunicazione/app/pdf/<token>/: il PDF come attachment, senza login."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, token):
        from api.services.ticket_pdf import generate_tickets_pdf

        tipo, ident = leggi(token)
        if tipo == "o":
            order = Order.objects.filter(public_id=ident).first()
            tickets = list(order.tickets.filter(status__in=Ticket.ACTIVE_STATUSES)
                           .select_related("category__event", "owner", "order").order_by("id")) if order else []
            nome = f"biglietti-{order.reference}.pdf" if order else ""
        elif tipo == "t":
            tickets = list(Ticket.objects.filter(pk=ident, status__in=Ticket.ACTIVE_STATUSES)
                           .select_related("category__event", "owner", "order"))
            nome = f"biglietto-{tickets[0].ticket_code}.pdf" if tickets else ""
        else:
            return _testo("Link scaduto: torna nell'app e tocca di nuovo «Scarica».", 404)
        if not tickets:
            return _testo("Nessun biglietto valido.", 404)
        resp = HttpResponse(generate_tickets_pdf(tickets).getvalue(), content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{nome}"'
        resp["Cache-Control"] = "private, no-store"
        return resp
