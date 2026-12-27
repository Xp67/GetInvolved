"""API delle richieste di fattura. Cliente: /api/fatture/ordini/<id>/. Staff: /api/fatture/richieste/.

Webhook SDI da ELEFIX: /api/v1/invoicing/event/ (percorso fisso del contratto, §16.5).
"""
import json
import logging

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework import serializers
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms
from backend.addon_comuni import callback_elefix_valida, file_response, permesso
from biglietteria.models import Order

from . import elefix, services
from .models import RichiestaFattura

logger = logging.getLogger(__name__)

PuoGestireFatture = permesso(Perms.INVOICES_MANAGE)


def _errore(exc):
    return Response({'code': exc.code, 'detail': exc.detail}, status=exc.status)


class RichiestaClienteSerializer(serializers.ModelSerializer):
    stato_label = serializers.CharField(source='get_stato_display', read_only=True)
    pdf_disponibile = serializers.SerializerMethodField()

    class Meta:
        model = RichiestaFattura
        fields = ['tipo', 'denominazione', 'partita_iva', 'codice_fiscale', 'codice_destinatario', 'pec',
                  'indirizzo', 'cap', 'comune', 'provincia', 'nazione', 'stato', 'stato_label', 'numero',
                  'richiesta_il', 'emessa_il', 'pdf_disponibile']

    def get_pdf_disponibile(self, r):
        return bool(r.elefix_invoice_id) and r.stato == RichiestaFattura.STATO_CONSEGNATA


class RichiestaStaffSerializer(RichiestaClienteSerializer):
    ordine = serializers.SerializerMethodField()
    nota_credito_stato_label = serializers.CharField(source='get_nota_credito_stato_display', read_only=True)
    serve_nota_credito = serializers.BooleanField(read_only=True)
    gestita_da = serializers.SerializerMethodField()

    class Meta(RichiestaClienteSerializer.Meta):
        fields = ['id'] + RichiestaClienteSerializer.Meta.fields + [
            'ordine', 'elefix_invoice_id', 'nota_credito_stato', 'nota_credito_stato_label', 'nota_credito_numero',
            'serve_nota_credito', 'notifiche', 'ultimo_errore', 'gestita_da', 'aggiornata_il']

    def get_ordine(self, r):
        o = r.order
        return {'id': str(o.public_id), 'reference': o.reference, 'status': o.status,
                'status_label': o.get_status_display(), 'buyer_email': o.buyer_email,
                'total_cents': o.total_cents, 'refunded_cents': o.refunded_cents, 'currency': o.currency,
                'paid_at': o.paid_at.isoformat() if o.paid_at else None, 'event_id': o.event_id}

    def get_gestita_da(self, r):
        u = r.gestita_da
        return None if u is None else (u.get_full_name() or u.username)


def stato_addon():
    return {
        'attivo': elefix.is_enabled(),
        'setup_url': elefix.setup_url(),
        'aliquota_iva': settings.FATTURE_ALIQUOTA_IVA,
    }


# --- Cliente ---------------------------------------------------------------------

class OrdineFatturaView(APIView):
    """GET la richiesta dell'ordine (404 se non c'è), PUT per chiederla o correggerla."""
    permission_classes = [IsAuthenticated]

    def _order(self, request, public_id):
        return get_object_or_404(Order, public_id=public_id, buyer=request.user)

    def get(self, request, public_id):
        order = self._order(request, public_id)
        richiesta = RichiestaFattura.objects.filter(order=order).first()
        if richiesta is None:
            return Response({'code': 'nessuna_richiesta', 'detail': 'Nessuna fattura richiesta.',
                             'fatturabile': order.status in services.STATI_ORDINE_FATTURABILE}, status=404)
        return Response(RichiestaClienteSerializer(richiesta).data)

    def put(self, request, public_id):
        order = self._order(request, public_id)
        if order.status not in services.STATI_ORDINE_FATTURABILE:
            return Response({'code': 'ordine_non_fatturabile', 'detail': 'Per questo ordine non si può chiedere la fattura.'},
                            status=409)
        s = services.DatiFatturaSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            richiesta = services.salva_dati(order, s.validated_data)
        except elefix.FatturaErrore as exc:
            return _errore(exc)
        return Response(RichiestaClienteSerializer(richiesta).data)


class OrdineCortesiaView(APIView):
    """PDF del documento di cortesia (non fiscale): sempre disponibile per un ordine pagato."""
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        richiesta = get_object_or_404(RichiestaFattura.objects.select_related('order__event'),
                                      order__public_id=public_id, order__buyer=request.user)
        if richiesta.order.paid_at is None:
            return Response({'code': 'ordine_non_pagato', 'detail': 'Il documento c\'è dopo il pagamento.'}, status=409)
        return file_response(services.pdf_cortesia(richiesta), 'application/pdf',
                             f'cortesia-{richiesta.order.reference}.pdf')


def _url_pdf(richiesta):
    """URL temporaneo (5 minuti) del PDF della fattura elettronica, in JSON: il browser lo
    apre da sé (un redirect dietro al JWT non si segue con un link)."""
    if not (richiesta.elefix_invoice_id and richiesta.stato == RichiestaFattura.STATO_CONSEGNATA):
        return Response({'code': 'pdf_non_disponibile', 'detail': 'PDF della fattura non disponibile: usa il documento di cortesia.'},
                        status=404)
    try:
        url = elefix.url_pdf(richiesta.elefix_invoice_id)
    except elefix.FatturaErrore as exc:
        return _errore(exc)
    if not url:
        return Response({'code': 'pdf_non_disponibile', 'detail': 'PDF non disponibile.'}, status=404)
    return Response({'url': url})


class OrdineFatturaPdfView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        richiesta = get_object_or_404(RichiestaFattura, order__public_id=public_id, order__buyer=request.user)
        return _url_pdf(richiesta)


# --- Staff -----------------------------------------------------------------------

class StatoView(APIView):
    permission_classes = [PuoGestireFatture]

    def get(self, request):
        return Response(stato_addon())


class Paginazione(PageNumberPagination):
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 200


class RichiesteView(APIView):
    """Elenco: ?evento=<id>&stato=richiesta,scartata&nota_credito=1 (solo quelle da stornare)."""
    permission_classes = [PuoGestireFatture]

    def get(self, request):
        qs = RichiestaFattura.objects.select_related('order__event', 'gestita_da')
        if request.GET.get('evento'):
            qs = qs.filter(order__event_id=request.GET['evento'])
        if request.GET.get('stato'):
            qs = qs.filter(stato__in=request.GET['stato'].split(','))
        q = (request.GET.get('q') or '').strip()
        if q:
            from django.db.models import Q
            qs = qs.filter(Q(order__reference__iexact=q) | Q(denominazione__icontains=q) | Q(partita_iva__icontains=q)
                           | Q(order__buyer_email__icontains=q))
        if request.GET.get('nota_credito') == '1':
            # Stessa regola di RichiestaFattura.serve_nota_credito, come filtro
            qs = qs.filter(stato__in=RichiestaFattura.STATI_EMESSA, order__refunded_cents__gt=0,
                           nota_credito_stato__in=(RichiestaFattura.NC_NESSUNA, RichiestaFattura.NC_SCARTATA))
        paginator = Paginazione()
        page = paginator.paginate_queryset(qs, request, view=self)
        risposta = paginator.get_paginated_response(RichiestaStaffSerializer(page, many=True).data)
        risposta.data['addon'] = stato_addon()
        return risposta


class RichiestaView(APIView):
    """GET o PATCH (lo staff corregge i dati prima di emettere)."""
    permission_classes = [PuoGestireFatture]

    def get(self, request, pk):
        return Response(RichiestaStaffSerializer(get_object_or_404(RichiestaFattura, pk=pk)).data)

    def patch(self, request, pk):
        richiesta = get_object_or_404(RichiestaFattura, pk=pk)
        dati = {**services.DatiFatturaSerializer(richiesta).data, **request.data}
        s = services.DatiFatturaSerializer(data=dati)
        s.is_valid(raise_exception=True)
        try:
            richiesta = services.salva_dati(richiesta.order, s.validated_data)
        except elefix.FatturaErrore as exc:
            return _errore(exc)
        return Response(RichiestaStaffSerializer(richiesta).data)


class AzioneView(APIView):
    """POST emetti / segna-emessa / annulla / nota-credito / segna-nota-credito."""
    permission_classes = [PuoGestireFatture]

    def post(self, request, pk, azione):
        richiesta = get_object_or_404(RichiestaFattura.objects.select_related('order__event'), pk=pk)
        numero = str(request.data.get('numero') or '')
        try:
            if azione == 'emetti':
                richiesta = services.emetti(richiesta, request.user)
            elif azione == 'segna-emessa':
                richiesta = services.segna_emessa(richiesta, request.user, numero)
            elif azione == 'annulla':
                richiesta = services.annulla(richiesta, request.user)
            elif azione == 'nota-credito':
                richiesta = services.emetti_nota_credito(richiesta, request.user)
            elif azione == 'segna-nota-credito':
                richiesta = services.emetti_nota_credito(richiesta, request.user, manuale=True, numero=numero)
            else:
                return Response({'code': 'azione_sconosciuta', 'detail': 'Azione sconosciuta.'}, status=404)
        except elefix.FatturaErrore as exc:
            return _errore(exc)
        return Response(RichiestaStaffSerializer(richiesta).data)


class StaffCortesiaView(APIView):
    permission_classes = [PuoGestireFatture]

    def get(self, request, pk):
        richiesta = get_object_or_404(RichiestaFattura.objects.select_related('order__event'), pk=pk)
        return file_response(services.pdf_cortesia(richiesta), 'application/pdf',
                             f'cortesia-{richiesta.order.reference}.pdf')


class StaffPdfView(APIView):
    permission_classes = [PuoGestireFatture]

    def get(self, request, pk):
        return _url_pdf(get_object_or_404(RichiestaFattura, pk=pk))


# --- Webhook ELEFIX ---------------------------------------------------------------

MAX_BODY = 256 * 1024


@csrf_exempt
@require_POST
def evento_sdi(request):
    """Notifiche SDI (RC/NS/MC/...) inoltrate da ELEFIX. Token obbligatorio, firma HMAC se presente."""
    body = request.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        return HttpResponse(status=413)
    if not callback_elefix_valida(request, body, firma_obbligatoria=False):
        return HttpResponse(status=403)
    try:
        data = json.loads(body)
    except ValueError:
        return HttpResponse(status=400)
    if not isinstance(data, dict):
        return HttpResponse(status=400)
    richiesta = services.applica_evento(data)
    if richiesta is None:
        logger.warning('Evento SDI per fattura sconosciuta %s', data.get('invoice_id'))
        return JsonResponse({'ok': True, 'ignored': True})
    return JsonResponse({'ok': True})
