"""API delle liberatorie. Titolare/acquirente: /api/liberatorie/biglietti/<codice>/ e /api/liberatorie/<id>/.
Staff (permesso releases.manage): /api/liberatorie/eventi/<id>/.

Callback della firma completata da ELEFIX: /api/v1/core/signature/callback/ (percorso fisso, §27.3).
"""
import json
import logging

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework import serializers
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Event, Ticket
from api.permission_registry import Perms
from backend.addon_comuni import callback_elefix_valida, file_response, permesso

from . import elefix, services
from .models import ImpostazioniLiberatorie, Liberatoria

logger = logging.getLogger(__name__)

PuoGestireLiberatorie = permesso(Perms.RELEASES_MANAGE)


def _errore(exc):
    return Response({'code': exc.code, 'detail': exc.detail}, status=exc.status)


def _staff(user):
    return user.is_authenticated and user.has_app_permission(Perms.RELEASES_MANAGE)


def stato_addon():
    return {
        'firma_online': elefix.is_enabled(),
        'stato': settings.SIGNATURE_STATUS or ('active' if elefix.is_enabled() else 'locked'),
        'ambiente': settings.SIGNATURE_ENVIRONMENT,
        'subscribe_url': settings.SIGNATURE_SUBSCRIBE_URL,
    }


class LiberatoriaSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source='public_id', read_only=True)
    tipo_label = serializers.CharField(source='get_tipo_display', read_only=True)
    stato_label = serializers.CharField(source='get_stato_display', read_only=True)
    ha_firmato = serializers.BooleanField(read_only=True)
    ticket_code = serializers.UUIDField(source='ticket.ticket_code', read_only=True)

    class Meta:
        model = Liberatoria
        fields = ['id', 'tipo', 'tipo_label', 'stato', 'stato_label', 'metodo', 'ticket_code',
                  'firmatario_nome', 'firmatario_cognome', 'firmatario_email', 'minore_nome', 'minore_data_nascita',
                  'signer_url', 'ambiente', 'ultimo_errore', 'nota_verifica', 'ha_firmato', 'firmata_il', 'creata_il']


class DatiFirmaSerializer(serializers.Serializer):
    nome = serializers.CharField(max_length=80)
    cognome = serializers.CharField(max_length=80)
    email = serializers.EmailField()
    telefono = serializers.CharField(max_length=20, required=False, allow_blank=True, default='')
    codice_fiscale = serializers.CharField(max_length=16, required=False, allow_blank=True, default='')
    minore_nome = serializers.CharField(max_length=160, required=False, allow_blank=True, default='')
    minore_data_nascita = serializers.DateField(required=False, allow_null=True, default=None)

    def validate(self, data):
        if self.context.get('tipo') == Liberatoria.TIPO_MINORI:
            if not data.get('minore_nome', '').strip():
                raise serializers.ValidationError({'minore_nome': 'Serve il nome del minore.'})
            nascita = data.get('minore_data_nascita')
            if not nascita:
                raise serializers.ValidationError({'minore_data_nascita': 'Serve la data di nascita del minore.'})
            if services.eta(nascita) >= 18:
                raise serializers.ValidationError({'minore_data_nascita': 'Il titolare è maggiorenne: basta la sua liberatoria.'})
        return data


def _ticket_per(user, ticket_code):
    """Il biglietto, se è dell'utente (acquirente o intestatario dell'account) o se l'utente è staff."""
    ticket = get_object_or_404(Ticket.objects.select_related('category__event', 'owner'), ticket_code=ticket_code)
    if ticket.owner_id != user.id and not _staff(user):
        return None
    return ticket


def _liberatoria_per(user, public_id):
    lib = get_object_or_404(Liberatoria.objects.select_related('ticket__category__event'), public_id=public_id)
    if lib.ticket.owner_id != user.id and not _staff(user):
        return None
    return lib


def _non_trovato():
    return Response({'code': 'not_found', 'detail': 'Non trovato.'}, status=404)


class BigliettoView(APIView):
    """GET: quali liberatorie servono per il biglietto e a che punto sono."""
    permission_classes = [IsAuthenticated]

    def get(self, request, ticket_code):
        ticket = _ticket_per(request.user, ticket_code)
        if ticket is None:
            return _non_trovato()
        imp = ImpostazioniLiberatorie.objects.filter(evento=ticket.category.event).first()
        tipi = imp.tipi_attivi() if imp else []
        esistenti = {lib.tipo: lib for lib in ticket.liberatorie.all()}
        return Response({
            'ticket_code': str(ticket.ticket_code),
            'firma_online': elefix.is_enabled(),
            'richieste': [{
                'tipo': tipo,
                'titolo': services.TITOLI[tipo],
                'obbligatoria': tipo == Liberatoria.TIPO_FOTO_VIDEO,
                'liberatoria': LiberatoriaSerializer(esistenti[tipo]).data if tipo in esistenti else None,
            } for tipo in tipi],
        })


class PreparaView(APIView):
    """POST: dati di chi firma → PDF; con l'add-on parte la firma online (signer_url)."""
    permission_classes = [IsAuthenticated]

    def post(self, request, ticket_code, tipo):
        ticket = _ticket_per(request.user, ticket_code)
        if ticket is None:
            return _non_trovato()
        if ticket.status not in Ticket.ACTIVE_STATUSES:
            return Response({'code': 'biglietto_non_valido', 'detail': 'Il biglietto non è valido.'}, status=409)
        if tipo not in dict(Liberatoria.TIPO_CHOICES):
            return _non_trovato()
        s = DatiFirmaSerializer(data=request.data, context={'tipo': tipo})
        s.is_valid(raise_exception=True)
        try:
            lib, avviso = services.prepara(ticket, tipo, s.validated_data, request.user)
        except services.LiberatoriaErrore as exc:
            return _errore(exc)
        return Response({'liberatoria': LiberatoriaSerializer(lib).data, 'avviso': avviso}, status=201)


class DocumentoView(APIView):
    """PDF da firmare (percorso manuale) o da rileggere."""
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        lib = _liberatoria_per(request.user, public_id)
        if lib is None:
            return _non_trovato()
        return file_response(bytes(lib.documento), 'application/pdf', f'liberatoria-{lib.tipo}-{lib.public_id}.pdf',
                             inline=request.GET.get('download') != '1')


class FirmatoView(APIView):
    """Copia firmata (resta leggibile anche con l'add-on spento)."""
    permission_classes = [IsAuthenticated]

    def get(self, request, public_id):
        lib = _liberatoria_per(request.user, public_id)
        if lib is None:
            return _non_trovato()
        if not lib.documento_firmato:
            return Response({'code': 'non_firmata', 'detail': 'Non ancora firmata.'}, status=404)
        estensione = {'image/jpeg': 'jpg', 'image/png': 'png'}.get(lib.documento_firmato_tipo, 'pdf')
        return file_response(bytes(lib.documento_firmato), lib.documento_firmato_tipo or 'application/pdf',
                             f'liberatoria-firmata-{lib.public_id}.{estensione}', inline=request.GET.get('download') != '1')


class CaricaView(APIView):
    """POST multipart ``file``: copia firmata a mano (PDF, JPG, PNG)."""
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, public_id):
        lib = _liberatoria_per(request.user, public_id)
        if lib is None:
            return _non_trovato()
        file = request.FILES.get('file')
        if file is None:
            return Response({'code': 'file_mancante', 'detail': 'Scegli il file firmato.'}, status=400)
        try:
            lib = services.carica_firmata(lib, file, request.user)
        except services.LiberatoriaErrore as exc:
            return _errore(exc)
        return Response(LiberatoriaSerializer(lib).data)


class AggiornaView(APIView):
    """POST: rilegge lo stato della firma online (se la callback non è ancora arrivata)."""
    permission_classes = [IsAuthenticated]

    def post(self, request, public_id):
        lib = _liberatoria_per(request.user, public_id)
        if lib is None:
            return _non_trovato()
        try:
            lib = services.aggiorna(lib)
        except elefix.FirmaErrore as exc:
            return _errore(exc)
        return Response(LiberatoriaSerializer(lib).data)


# --- Staff -----------------------------------------------------------------------

class ImpostazioniSerializer(serializers.ModelSerializer):
    class Meta:
        model = ImpostazioniLiberatorie
        fields = ['foto_video_attiva', 'testo_foto_video', 'minori_ammessi', 'testo_minori', 'aggiornate_il']
        read_only_fields = ['aggiornate_il']


class ImpostazioniView(APIView):
    permission_classes = [PuoGestireLiberatorie]

    def get(self, request, event_id):
        imp = services.impostazioni(get_object_or_404(Event, pk=event_id))
        return Response({**ImpostazioniSerializer(imp).data, 'addon': stato_addon()})

    def put(self, request, event_id):
        imp = services.impostazioni(get_object_or_404(Event, pk=event_id))
        s = ImpostazioniSerializer(imp, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response({**s.data, 'addon': stato_addon()})

    patch = put


class EventoView(APIView):
    """Chi ha firmato: una riga per biglietto valido, con lo stato di ogni liberatoria prevista."""
    permission_classes = [PuoGestireLiberatorie]

    def get(self, request, event_id):
        evento = get_object_or_404(Event, pk=event_id)
        imp = services.impostazioni(evento)
        tipi = imp.tipi_attivi()
        tickets = (Ticket.objects.filter(category__event=evento, status__in=Ticket.ACTIVE_STATUSES)
                   .select_related('category', 'owner', 'order').prefetch_related('liberatorie').order_by('holder_name', 'id'))
        q = (request.GET.get('q') or '').strip().lower()
        righe, conteggi = [], {t: {'firmata': 0, 'da_verificare': 0, 'mancante': 0} for t in tipi}
        for t in tickets:
            libs = {lib.tipo: lib for lib in t.liberatorie.all()}
            if q and q not in t.display_holder_name.lower() and q not in (t.order.reference.lower() if t.order else ''):
                continue
            for tipo in tipi:
                lib = libs.get(tipo)
                chiave = ('firmata' if lib and lib.stato == Liberatoria.STATO_FIRMATA else
                          'da_verificare' if lib and lib.stato == Liberatoria.STATO_CARICATA else 'mancante')
                if tipo == Liberatoria.TIPO_MINORI and lib is None:
                    continue  # il consenso minori serve solo per chi è minorenne
                conteggi[tipo][chiave] += 1
            righe.append({
                'ticket_code': str(t.ticket_code), 'holder_name': t.display_holder_name, 'category': t.category.name,
                'order_reference': t.order.reference if t.order else '', 'buyer_email': t.owner.email,
                'liberatorie': {tipo: LiberatoriaSerializer(libs[tipo]).data if tipo in libs else None for tipo in tipi},
            })
        filtro = request.GET.get('filtro')
        if filtro == 'da_verificare':
            righe = [r for r in righe if any(l and l['stato'] == Liberatoria.STATO_CARICATA for l in r['liberatorie'].values())]
        elif filtro == 'mancanti' and Liberatoria.TIPO_FOTO_VIDEO in tipi:
            righe = [r for r in righe if not (r['liberatorie'][Liberatoria.TIPO_FOTO_VIDEO] or {}).get('stato') == Liberatoria.STATO_FIRMATA]
        return Response({'tipi': tipi, 'titoli': {t: services.TITOLI[t] for t in tipi}, 'conteggi': conteggi,
                         'righe': righe, 'addon': stato_addon()})


class VerificaView(APIView):
    """POST {approva: true|false, nota}: copia caricata a mano."""
    permission_classes = [PuoGestireLiberatorie]

    def post(self, request, public_id):
        lib = get_object_or_404(Liberatoria, public_id=public_id)
        try:
            lib = services.verifica(lib, bool(request.data.get('approva')), str(request.data.get('nota') or ''), request.user)
        except services.LiberatoriaErrore as exc:
            return _errore(exc)
        return Response(LiberatoriaSerializer(lib).data)


# --- ELEFIX -----------------------------------------------------------------------

# Il PDF firmato arriva in base64 nel corpo
MAX_BODY = 25 * 1024 * 1024


@csrf_exempt
@require_POST
def callback_firma(request):
    body = request.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        return HttpResponse(status=413)
    if not callback_elefix_valida(request, body):
        return HttpResponse(status=403)
    try:
        data = json.loads(body)
    except ValueError:
        return HttpResponse(status=400)
    if not isinstance(data, dict):
        return HttpResponse(status=400)
    try:
        lib = services.applica_callback(data)
    except services.LiberatoriaErrore as exc:
        return JsonResponse({'ok': False, 'code': exc.code}, status=exc.status)
    if lib is None:
        logger.warning('Callback firma per richiesta sconosciuta %s', data.get('request_id'))
        return JsonResponse({'ok': True, 'ignored': True})
    return JsonResponse({'ok': True})
