"""API delle spese dell'evento (permesso expenses.manage): /api/spese/.

``POST analizza/`` legge il totale dalla foto con l'add-on AI e lo propone; la spesa si
salva sempre con l'importo confermato dallo staff. Senza add-on la stessa pagina
funziona a mano (guida §30.1).
"""
import hashlib
import logging
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.core import signing
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms
from backend.addon_comuni import file_response, permesso

from . import elefix
from .models import Spesa

logger = logging.getLogger(__name__)

PuoGestireSpese = permesso(Perms.EXPENSES_MANAGE)
SALT_PROPOSTA = 'spese.proposta-ai'
PROPOSTA_MAX_AGE = 60 * 60  # la proposta vale per il salvataggio entro un'ora


class _AnalisiRate(SimpleRateThrottle):
    impostazione = ''

    def get_rate(self):
        return getattr(settings, self.impostazione)

    def get_cache_key(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return None
        return f'spese:ai:{self.impostazione}:u{request.user.pk}'


class AnalisiMinuto(_AnalisiRate):
    scope = 'spese_ai_minuto'
    impostazione = 'SPESE_AI_RATE_MINUTO'


class AnalisiGiorno(_AnalisiRate):
    scope = 'spese_ai_giorno'
    impostazione = 'SPESE_AI_RATE_GIORNO'


def stato_addon():
    return {
        'ai_attiva': elefix.is_enabled(),
        'stato': settings.ELEFIX_AI_STATUS or ('active' if elefix.is_enabled() else 'locked'),
        'subscribe_url': settings.ELEFIX_AI_SUBSCRIBE_URL,
    }


def _leggi_foto(file):
    if file is None:
        return None, None
    if file.size > elefix.MAX_FOTO:
        raise serializers.ValidationError({'foto': 'Foto troppo grande (massimo 10 MB).'})
    contenuto = file.read()
    tipo = _tipo_immagine(contenuto)
    if tipo is None:
        raise serializers.ValidationError({'foto': 'Carica una foto JPG, PNG, WEBP o GIF.'})
    return contenuto, tipo


def _tipo_immagine(b):
    if b.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if b.startswith(b'\x89PNG'):
        return 'image/png'
    if b[:4] == b'RIFF' and b[8:12] == b'WEBP':
        return 'image/webp'
    if b[:6] in (b'GIF87a', b'GIF89a'):
        return 'image/gif'
    return None


def _cents(valore):
    try:
        importo = Decimal(str(valore).replace(',', '.'))
    except (InvalidOperation, ValueError):
        return None
    return int((importo * 100).quantize(Decimal('1'))) if importo >= 0 else None


class StatoView(APIView):
    permission_classes = [PuoGestireSpese]

    def get(self, request):
        return Response(stato_addon())


class AnalizzaView(APIView):
    """POST multipart ``foto`` → proposta {importo_cents, valuta, esercente, data, confidenza, proposta}."""
    permission_classes = [PuoGestireSpese]
    parser_classes = [MultiPartParser, FormParser]
    throttle_classes = [AnalisiMinuto, AnalisiGiorno]

    def post(self, request):
        if not elefix.is_enabled():
            return Response({'code': 'ai_non_attiva', 'detail': 'Lettura automatica non attiva: inserisci l\'importo a mano.'},
                            status=409)
        contenuto, tipo = _leggi_foto(request.FILES.get('foto'))
        if contenuto is None:
            return Response({'code': 'foto_mancante', 'detail': 'Scegli la foto dello scontrino.'}, status=400)
        esito = elefix.analizza_scontrino(contenuto, content_type=tipo, nome_file=request.FILES['foto'].name[:100])
        if not esito.get('ok'):
            code, status = esito.get('code') or '', esito.get('status_code') or 0
            if status == 403 or code == 'addon_required':
                return Response({'code': 'ai_non_attiva', 'detail': 'Lettura automatica non attiva: inserisci l\'importo a mano.'}, status=409)
            if status == 422:
                return Response({'code': 'non_leggibile', 'detail': 'Non riesco a leggere il totale: inseriscilo a mano.'}, status=422)
            if status == 429:
                return Response({'code': 'troppe_analisi', 'detail': 'Troppe letture per oggi: inserisci l\'importo a mano.'}, status=429)
            return Response({'code': 'non_disponibile', 'detail': 'Lettura automatica non disponibile: inserisci l\'importo a mano.'},
                            status=502)
        importo = _cents(esito.get('importo'))
        if importo is None:
            return Response({'code': 'non_leggibile', 'detail': 'Non riesco a leggere il totale: inseriscilo a mano.'}, status=422)
        confidenza = float(esito.get('confidence') or 0)
        modello = str(esito.get('model') or '')[:80]
        # Lega la proposta alla foto: al salvataggio la registriamo solo se la foto è la stessa
        proposta = signing.dumps({'h': hashlib.sha256(contenuto).hexdigest(), 'i': importo, 'c': confidenza, 'm': modello},
                                 salt=SALT_PROPOSTA)
        return Response({
            'importo_cents': importo, 'valuta': esito.get('valuta') or 'EUR', 'esercente': esito.get('esercente') or '',
            'data': esito.get('data'), 'confidenza': confidenza, 'proposta': proposta,
        })


class SpesaSerializer(serializers.ModelSerializer):
    categoria_label = serializers.CharField(source='get_categoria_display', read_only=True)
    ha_foto = serializers.BooleanField(read_only=True)
    letta_da_ai = serializers.BooleanField(read_only=True)
    creata_da = serializers.SerializerMethodField()

    class Meta:
        model = Spesa
        fields = ['id', 'evento', 'descrizione', 'categoria', 'categoria_label', 'importo_cents', 'valuta', 'data',
                  'esercente', 'ha_foto', 'letta_da_ai', 'importo_proposto_cents', 'confidenza', 'creata_da', 'creata_il']
        read_only_fields = ['importo_proposto_cents', 'confidenza', 'creata_il']

    def get_creata_da(self, s):
        u = s.creata_da
        return None if u is None else (u.get_full_name() or u.username)

    def validate_importo_cents(self, value):
        if value <= 0:
            raise serializers.ValidationError('L\'importo deve essere maggiore di zero.')
        return value


def _applica_proposta(spesa, token, contenuto):
    """Registra la proposta dell'AI solo se il token è valido e la foto è la stessa analizzata."""
    if not token or not contenuto:
        return
    try:
        dati = signing.loads(token, salt=SALT_PROPOSTA, max_age=PROPOSTA_MAX_AGE)
    except signing.BadSignature:
        return
    if dati.get('h') == hashlib.sha256(contenuto).hexdigest():
        spesa.importo_proposto_cents = dati.get('i')
        spesa.confidenza = dati.get('c')
        spesa.modello = dati.get('m') or ''


class SpeseView(APIView):
    """GET ?evento=<id>; POST multipart (evento, descrizione, categoria, importo_cents, data, esercente, foto, proposta)."""
    permission_classes = [PuoGestireSpese]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        evento = get_object_or_404(Event, pk=request.GET.get('evento') or 0)
        spese = Spesa.objects.filter(evento=evento).select_related('creata_da')
        return Response({'spese': SpesaSerializer(spese, many=True).data, 'addon': stato_addon()})

    def post(self, request):
        s = SpesaSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        contenuto, tipo = _leggi_foto(request.FILES.get('foto'))
        spesa = Spesa(**s.validated_data, creata_da=request.user)
        if contenuto:
            spesa.foto, spesa.foto_tipo = contenuto, tipo
            _applica_proposta(spesa, request.data.get('proposta'), contenuto)
        spesa.save()
        return Response(SpesaSerializer(spesa).data, status=201)


class SpesaView(APIView):
    permission_classes = [PuoGestireSpese]
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def patch(self, request, pk):
        spesa = get_object_or_404(Spesa, pk=pk)
        dati = {k: v for k, v in request.data.items() if k in ('descrizione', 'categoria', 'importo_cents', 'data', 'esercente')}
        s = SpesaSerializer(spesa, data=dati, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)

    def delete(self, request, pk):
        get_object_or_404(Spesa, pk=pk).delete()
        return Response(status=204)


class FotoView(APIView):
    permission_classes = [PuoGestireSpese]

    def get(self, request, pk):
        spesa = get_object_or_404(Spesa, pk=pk)
        if not spesa.foto:
            return Response({'code': 'senza_foto', 'detail': 'Spesa senza foto.'}, status=404)
        estensione = spesa.foto_tipo.split('/')[-1] if spesa.foto_tipo else 'jpg'
        return file_response(bytes(spesa.foto), spesa.foto_tipo or 'image/jpeg', f'scontrino-{spesa.pk}.{estensione}')


class RiepilogoView(APIView):
    """Totale spese dell'evento accanto agli incassi netti della biglietteria."""
    permission_classes = [PuoGestireSpese]

    def get(self, request):
        from biglietteria.models import PaymentRecord

        evento = get_object_or_404(Event, pk=request.GET.get('evento') or 0)
        spese = Spesa.objects.filter(evento=evento)
        totale = spese.aggregate(n=Sum('importo_cents'))['n'] or 0
        per_categoria = {c: n for c, n in spese.values_list('categoria').annotate(n=Sum('importo_cents'))}
        primari = PaymentRecord.objects.filter(order__event=evento, kind=PaymentRecord.KIND_PRIMARY)
        incassi = (primari.aggregate(n=Sum('amount_cents'))['n'] or 0) - (primari.aggregate(n=Sum('refunded_cents'))['n'] or 0)
        return Response({
            'evento': {'id': evento.id, 'title': evento.title},
            'spese_cents': totale,
            'numero_spese': spese.count(),
            'per_categoria': [{'categoria': c, 'label': dict(Spesa.CATEGORIA_CHOICES).get(c, c), 'importo_cents': n}
                              for c, n in sorted(per_categoria.items(), key=lambda x: -x[1])],
            'incassi_netti_cents': incassi,
            'margine_cents': incassi - totale,
        })
