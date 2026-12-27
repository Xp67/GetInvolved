"""API dei bonifici. Staff (permesso payments.bank_transfers): /api/bonifici/.

Webhook degli accrediti da ELEFIX: /api/v1/banking/internal/transactions/ (percorso fisso, §28.3).
Ritorno dalla banca dopo il consenso: /impostazioni/banca?connected=0|1 (fisso, §28.2) → pannello.
"""
import json
import logging
import re
from datetime import timedelta

from django.http import HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework import serializers
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permission_registry import Perms
from backend.addon_comuni import callback_elefix_valida, permesso
from biglietteria.models import Order

from . import elefix, services
from .models import ImpostazioniBonifico, Movimento

logger = logging.getLogger(__name__)

PuoGestireBonifici = permesso(Perms.PAYMENTS_BANK_TRANSFERS)
# Quanti giorni prima della scadenza del consenso proporre "Ricollega" (§28.4, C4Outdoor: 14)
GIORNI_AVVISO_CONSENSO = 14
IBAN_RE = re.compile(r'^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$')


def _errore(exc):
    return Response({'code': exc.code, 'detail': exc.detail}, status=exc.status)


class ImpostazioniSerializer(serializers.ModelSerializer):
    utilizzabile = serializers.BooleanField(read_only=True)

    class Meta:
        model = ImpostazioniBonifico
        fields = ['attivo', 'intestatario', 'iban', 'banca', 'giorni_per_pagare', 'utilizzabile']

    def validate_iban(self, value):
        value = re.sub(r'\s+', '', value or '').upper()
        if value and not IBAN_RE.match(value):
            raise serializers.ValidationError('IBAN non valido.')
        return value

    def validate_giorni_per_pagare(self, value):
        if not 1 <= value <= 14:
            raise serializers.ValidationError('Da 1 a 14 giorni.')
        return value

    def validate(self, data):
        attivo = data.get('attivo', getattr(self.instance, 'attivo', False))
        iban = data.get('iban', getattr(self.instance, 'iban', ''))
        intestatario = data.get('intestatario', getattr(self.instance, 'intestatario', ''))
        if attivo and not (iban and intestatario.strip()):
            raise serializers.ValidationError('Per offrire il bonifico servono intestatario e IBAN.')
        return data


class MovimentoSerializer(serializers.ModelSerializer):
    esito_label = serializers.CharField(source='get_esito_display', read_only=True)
    ordine = serializers.SerializerMethodField()

    class Meta:
        model = Movimento
        fields = ['id', 'importo_cents', 'valuta', 'data_valuta', 'causale', 'controparte_nome', 'controparte_iban',
                  'ambiente', 'esito', 'esito_label', 'nota', 'ordine', 'ricevuto_il', 'gestito_il']

    def get_ordine(self, m):
        o = m.ordine
        return None if o is None else {'id': str(o.public_id), 'reference': o.reference, 'status': o.status,
                                       'status_label': o.get_status_display(), 'total_cents': o.total_cents}


def _ordine_bonifico(o):
    return {
        'id': str(o.public_id), 'reference': o.reference, 'status': o.status, 'status_label': o.get_status_display(),
        'buyer_email': o.buyer_email, 'buyer_name': o.buyer.get_full_name() or o.buyer.username,
        'total_cents': o.total_cents, 'currency': o.currency, 'quantity': o.quantity,
        'expires_at': o.expires_at.isoformat(), 'created_at': o.created_at.isoformat(),
        'paid_at': o.paid_at.isoformat() if o.paid_at else None, 'causale': services.causale(o),
        'event_id': o.event_id,
    }


def _connessione():
    """Stato del conto collegato su ELEFIX, con l'avviso di rinnovo del consenso."""
    if not elefix.is_enabled():
        return None, None
    try:
        dati = elefix.stato()
    except elefix.BancaErrore as exc:
        return None, {'code': exc.code, 'detail': exc.detail}
    scadenza = parse_datetime(str(dati.get('consent_expires_at') or '')) if dati.get('consent_expires_at') else None
    dati['da_rinnovare'] = bool(
        dati.get('status') == 'expired'
        or (scadenza and scadenza - timezone.now() < timedelta(days=GIORNI_AVVISO_CONSENSO)))
    return dati, None


class StatoView(APIView):
    """GET: add-on, conto collegato, impostazioni del bonifico al checkout."""
    permission_classes = [PuoGestireBonifici]

    def get(self, request):
        connessione, errore = _connessione()
        return Response({
            'addon_attivo': elefix.is_enabled(),
            'ambiente': elefix.ambiente(),
            'connessione': connessione,
            'errore_connessione': errore,
            'impostazioni': ImpostazioniSerializer(ImpostazioniBonifico.load()).data,
            'da_verificare': Movimento.objects.filter(esito=Movimento.ESITO_DA_VERIFICARE).count(),
        })


class ImpostazioniView(APIView):
    permission_classes = [PuoGestireBonifici]

    def put(self, request):
        s = ImpostazioniSerializer(ImpostazioniBonifico.load(), data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)

    patch = put


class BancheView(APIView):
    permission_classes = [PuoGestireBonifici]

    def get(self, request):
        paese = (request.GET.get('country') or 'IT').upper()[:2]
        try:
            return Response({'banche': elefix.banche(paese)})
        except elefix.BancaErrore as exc:
            return _errore(exc)


class CollegaView(APIView):
    permission_classes = [PuoGestireBonifici]

    def post(self, request):
        nome = str(request.data.get('aspsp_name') or '').strip()
        paese = str(request.data.get('aspsp_country') or 'IT').upper()[:2]
        if not nome:
            return Response({'code': 'banca_mancante', 'detail': 'Scegli la banca.'}, status=400)
        try:
            return Response({'authorization_url': elefix.collega(nome, paese)})
        except elefix.BancaErrore as exc:
            return _errore(exc)


class LeggiView(APIView):
    permission_classes = [PuoGestireBonifici]

    def post(self, request):
        try:
            return Response(elefix.leggi())
        except elefix.BancaErrore as exc:
            return _errore(exc)


class ScollegaView(APIView):
    permission_classes = [PuoGestireBonifici]

    def post(self, request):
        try:
            return Response(elefix.scollega())
        except elefix.BancaErrore as exc:
            return _errore(exc)


class Paginazione(PageNumberPagination):
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 200


class MovimentiView(APIView):
    """?esito=da_verificare,non_trovato"""
    permission_classes = [PuoGestireBonifici]

    def get(self, request):
        qs = Movimento.objects.select_related('ordine')
        if request.GET.get('esito'):
            qs = qs.filter(esito__in=request.GET['esito'].split(','))
        paginator = Paginazione()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(MovimentoSerializer(page, many=True).data)


class MovimentoAzioneView(APIView):
    """POST abbina {ordine: "<codice>"} / ignora."""
    permission_classes = [PuoGestireBonifici]

    def post(self, request, pk, azione):
        mov = get_object_or_404(Movimento, pk=pk)
        try:
            if azione == 'abbina':
                mov, _ = services.abbina_manuale(mov, str(request.data.get('ordine') or ''), request.user)
            elif azione == 'ignora':
                mov = services.ignora(mov, request.user)
            else:
                return Response({'code': 'azione_sconosciuta', 'detail': 'Azione sconosciuta.'}, status=404)
        except services.BonificoErrore as exc:
            return _errore(exc)
        return Response(MovimentoSerializer(mov).data)


class OrdiniView(APIView):
    """Ordini con bonifico: ?evento=<id>&stato=pending,expired (default: in attesa e scaduti)."""
    permission_classes = [PuoGestireBonifici]

    def get(self, request):
        stati = (request.GET.get('stato') or 'pending,expired').split(',')
        qs = (Order.objects.filter(payment_provider=Order.PROVIDER_BONIFICO, status__in=stati)
              .select_related('buyer').prefetch_related('lines').order_by('expires_at'))
        if request.GET.get('evento'):
            qs = qs.filter(event_id=request.GET['evento'])
        paginator = Paginazione()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response([_ordine_bonifico(o) for o in page])


class SegnaPagatoView(APIView):
    permission_classes = [PuoGestireBonifici]

    def post(self, request, public_id):
        order = get_object_or_404(Order, public_id=public_id)
        try:
            order, esito = services.segna_pagato(order, request.user)
        except services.BonificoErrore as exc:
            return _errore(exc)
        order.refresh_from_db()
        return Response({'esito': esito, 'nota': services.NOTE_ESITO.get(esito, esito), 'ordine': _ordine_bonifico(order)})


# --- ELEFIX -----------------------------------------------------------------------

MAX_BODY = 2 * 1024 * 1024


@csrf_exempt
@require_POST
def transazioni(request):
    """Accrediti contabilizzati dal broker (§28.3): token + firma HMAC obbligatori."""
    body = request.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        return HttpResponse(status=413)
    if not callback_elefix_valida(request, body):
        return HttpResponse(status=403)
    try:
        data = json.loads(body)
    except ValueError:
        return HttpResponse(status=400)
    if not isinstance(data, dict) or not isinstance(data.get('transactions', []), list):
        return HttpResponse(status=400)
    try:
        nuovi = services.registra_movimenti(data.get('transactions'), data.get('environment'))
    except Exception:
        # ELEFIX riprova: il cursore non avanza se il push fallisce (§28.4)
        logger.exception('Accrediti Open Banking non registrati')
        return HttpResponse(status=500)
    return JsonResponse({'ok': True, 'new': nuovi})


def ritorno_banca(request):
    """La banca riporta qui il browser dopo il consenso: lo mandiamo alla sezione del pannello."""
    esito = '1' if request.GET.get('connected') == '1' else '0'
    return HttpResponseRedirect(f'/gestione/?section=bonifici&connected={esito}')
